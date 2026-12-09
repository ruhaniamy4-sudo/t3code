const fs = require("node:fs");
const path = require("node:path");
const { withAppBuildGradle } = require("expo/config-plugins");

const RELEASE_SIGNING_CONFIG_BLOCK = `        release {
            def t3KeystorePath = System.getenv('T3CODE_ANDROID_KEYSTORE_PATH') ?: findProperty('T3CODE_ANDROID_KEYSTORE_PATH')
            def t3KeystorePassword = System.getenv('T3CODE_ANDROID_KEYSTORE_PASSWORD') ?: findProperty('T3CODE_ANDROID_KEYSTORE_PASSWORD')
            def t3KeyAlias = System.getenv('T3CODE_ANDROID_KEY_ALIAS') ?: findProperty('T3CODE_ANDROID_KEY_ALIAS')
            def t3KeyPassword = System.getenv('T3CODE_ANDROID_KEY_PASSWORD') ?: findProperty('T3CODE_ANDROID_KEY_PASSWORD')
            if (t3KeystorePath && t3KeystorePassword && t3KeyAlias && t3KeyPassword) {
                storeFile file(t3KeystorePath)
                storePassword t3KeystorePassword
                keyAlias t3KeyAlias
                keyPassword t3KeyPassword
            }
        }`;

const ENV_KEYS = [
  "T3CODE_ANDROID_KEYSTORE_PATH",
  "T3CODE_ANDROID_KEYSTORE_PASSWORD",
  "T3CODE_ANDROID_KEY_ALIAS",
  "T3CODE_ANDROID_KEY_PASSWORD",
];

function resolveReleaseSigningEnv(env = process.env) {
  const values = {
    keystorePath: env.T3CODE_ANDROID_KEYSTORE_PATH?.trim() ?? "",
    keystorePassword: env.T3CODE_ANDROID_KEYSTORE_PASSWORD ?? "",
    keyAlias: env.T3CODE_ANDROID_KEY_ALIAS?.trim() ?? "",
    keyPassword: env.T3CODE_ANDROID_KEY_PASSWORD ?? "",
  };

  const anySet =
    values.keystorePath.length > 0 ||
    values.keystorePassword.length > 0 ||
    values.keyAlias.length > 0 ||
    values.keyPassword.length > 0;

  if (!anySet) {
    return null;
  }

  const missing = ENV_KEYS.filter((key) => {
    const raw = env[key];
    return (
      raw == null ||
      (key === "T3CODE_ANDROID_KEYSTORE_PATH" || key === "T3CODE_ANDROID_KEY_ALIAS"
        ? raw.trim().length === 0
        : raw.length === 0)
    );
  });

  if (missing.length > 0) {
    throw new Error(
      `withAndroidReleaseKeystore: missing release signing env var(s): ${missing.join(", ")}`,
    );
  }

  const resolvedPath = path.resolve(values.keystorePath);
  if (!fs.existsSync(resolvedPath)) {
    throw new Error(`withAndroidReleaseKeystore: keystore file not found at "${resolvedPath}"`);
  }

  return {
    ...values,
    keystorePath: resolvedPath,
  };
}

function applyAndroidReleaseSigningToBuildGradle(contents) {
  let next = contents;

  const signingConfigsPattern =
    /(signingConfigs\s*\{[\s\S]*?debug\s*\{[\s\S]*?\}\s*)(\r?\n\s*\}\s*\r?\n\s*buildTypes\s*\{)/;
  const signingMatch = signingConfigsPattern.exec(next);
  if (!signingMatch) {
    throw new Error(
      "withAndroidReleaseKeystore: could not locate signingConfigs/buildTypes anchor in app/build.gradle.",
    );
  }

  if (
    !/\bsigningConfigs\s*\{[\s\S]*?\brelease\s*\{[\s\S]*?\}\s*\r?\n\s*\}\s*\r?\n\s*buildTypes\s*\{/.test(
      next,
    )
  ) {
    next = next.replace(signingConfigsPattern, `$1\n${RELEASE_SIGNING_CONFIG_BLOCK}$2`);
  }

  const buildTypesReleasePattern =
    /(buildTypes\s*\{[\s\S]*?\brelease\s*\{[\s\S]*?)signingConfig\s+signingConfigs\.debug/;
  if (!buildTypesReleasePattern.test(next)) {
    if (
      !/buildTypes\s*\{[\s\S]*?\brelease\s*\{[\s\S]*?signingConfig\s+signingConfigs\.release/.test(
        next,
      )
    ) {
      throw new Error(
        "withAndroidReleaseKeystore: could not locate buildTypes.release signingConfig in app/build.gradle.",
      );
    }
    return next;
  }

  return next.replace(buildTypesReleasePattern, "$1signingConfig signingConfigs.release");
}

function withAndroidReleaseKeystore(config) {
  const signing = resolveReleaseSigningEnv(process.env);
  if (!signing) {
    return config;
  }

  return withAppBuildGradle(config, (nextConfig) => {
    if (nextConfig.modResults.language !== "groovy") {
      throw new Error("withAndroidReleaseKeystore: app/build.gradle must be Groovy.");
    }
    nextConfig.modResults.contents = applyAndroidReleaseSigningToBuildGradle(
      nextConfig.modResults.contents,
    );
    return nextConfig;
  });
}

module.exports = withAndroidReleaseKeystore;
module.exports.resolveReleaseSigningEnv = resolveReleaseSigningEnv;
module.exports.applyAndroidReleaseSigningToBuildGradle = applyAndroidReleaseSigningToBuildGradle;
