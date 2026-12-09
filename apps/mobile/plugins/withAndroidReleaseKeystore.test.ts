import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";

const require = NodeModule.createRequire(import.meta.url);
const { applyAndroidReleaseSigningToBuildGradle, resolveReleaseSigningEnv } =
  require("./withAndroidReleaseKeystore.cjs") as {
    applyAndroidReleaseSigningToBuildGradle: (contents: string) => string;
    resolveReleaseSigningEnv: (
      env?: Record<string, string | undefined>,
    ) => { keystorePath: string; keyAlias: string } | null;
  };

const SAMPLE_BUILD_GRADLE = `android {
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // Caution! In production, you need to generate your own keystore file.
            signingConfig signingConfigs.debug
            minifyEnabled enableMinifyInReleaseBuilds
        }
    }
}
`;

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

describe("withAndroidReleaseKeystore", () => {
  it("returns null when release keystore env vars are unset", () => {
    expect(resolveReleaseSigningEnv({})).toBeNull();
  });

  it("throws when release keystore env vars are only partially configured", () => {
    expect(() =>
      resolveReleaseSigningEnv({
        T3CODE_ANDROID_KEYSTORE_PATH: "C:\\missing.jks",
      }),
    ).toThrow("missing release signing env var(s)");
  });

  it("validates keystore existence when all env vars are set", () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-keystore-test-"));
    tempDirs.push(dir);
    const keystorePath = NodePath.join(dir, "release.jks");
    NodeFS.writeFileSync(keystorePath, "stub");

    const resolved = resolveReleaseSigningEnv({
      T3CODE_ANDROID_KEYSTORE_PATH: keystorePath,
      T3CODE_ANDROID_KEYSTORE_PASSWORD: "secret",
      T3CODE_ANDROID_KEY_ALIAS: "t3code-release",
      T3CODE_ANDROID_KEY_PASSWORD: "secret",
    });
    expect(resolved?.keystorePath).toBe(NodePath.resolve(keystorePath));
    expect(resolved?.keyAlias).toBe("t3code-release");
  });

  it("adds signingConfigs.release and switches buildTypes.release idempotently", () => {
    const once = applyAndroidReleaseSigningToBuildGradle(SAMPLE_BUILD_GRADLE);
    expect(once).toContain("signingConfigs.release");
    expect(once).toMatch(/buildTypes\s*\{\s*debug\s*\{\s*signingConfig signingConfigs\.debug/);
    expect(once).toMatch(/release\s*\{[\s\S]*signingConfig signingConfigs\.release/);
    expect(applyAndroidReleaseSigningToBuildGradle(once)).toBe(once);
  });
});
