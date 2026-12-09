export const DEFAULT_GITHUB_APK_REPO = "ruhaniamy4-sudo/t3code";

const GITHUB_API_BASE = "https://api.github.com";
const MAX_CHECKSUM_SIDECAR_BYTES = 64 * 1024;
const ALLOWED_GITHUB_HOSTS = ["github.com", "api.github.com", "githubusercontent.com"] as const;

export interface GithubReleaseAssetPayload {
  readonly name?: unknown;
  readonly browser_download_url?: unknown;
  readonly size?: unknown;
  readonly content_type?: unknown;
  readonly digest?: unknown;
}

export interface GithubReleasePayload {
  readonly tag_name?: unknown;
  readonly name?: unknown;
  readonly body?: unknown;
  readonly draft?: unknown;
  readonly prerelease?: unknown;
  readonly published_at?: unknown;
  readonly html_url?: unknown;
  readonly assets?: unknown;
}

export interface ParsedApkSemver {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly prerelease: ReadonlyArray<string>;
  readonly normalized: string;
}

export interface GithubApkAsset {
  readonly name: string;
  readonly downloadUrl: string;
  readonly sizeBytes: number;
  readonly contentType: string;
  readonly digestSha256?: string | undefined;
}

export interface GithubChecksumAsset {
  readonly name: string;
  readonly downloadUrl: string;
  readonly sizeBytes: number;
}

export interface GithubApkReleaseInfo {
  readonly tagName: string;
  readonly version: string;
  readonly releaseName: string;
  readonly notes: string;
  readonly publishedAt: string | null;
  readonly htmlUrl: string | null;
  readonly prerelease: boolean;
  readonly asset: GithubApkAsset;
  readonly checksumAsset?: GithubChecksumAsset | undefined;
  readonly expectedSha256: string | null;
}

export interface FetchGithubApkReleaseOptions {
  readonly repo?: string | undefined;
  readonly includePrereleases?: boolean | undefined;
  readonly preferredAbi?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}

export function isTrustedGithubDownloadUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  const host = parsed.hostname.toLowerCase();
  return ALLOWED_GITHUB_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

export function parseApkSemver(rawVersion: string): ParsedApkSemver | null {
  const trimmed = rawVersion.trim().replace(/^v(?=\d)/i, "");
  const withoutBuild = trimmed.split("+", 1)[0] ?? "";
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?$/.exec(withoutBuild);
  if (!match) return null;

  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = match[3] !== undefined ? Number(match[3]) : 0;
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return null;
  }
  const prerelease = match[4]
    ? match[4]
        .split(".")
        .map((part) => part.trim())
        .filter((part) => part.length > 0)
    : [];
  const base = `${major}.${minor}.${patch}`;
  const normalized = prerelease.length > 0 ? `${base}-${prerelease.join(".")}` : base;

  return { major, minor, patch, prerelease, normalized };
}

export function compareApkVersions(leftRaw: string, rightRaw: string): number {
  const left = parseApkSemver(leftRaw);
  const right = parseApkSemver(rightRaw);
  if (!left || !right) {
    throw new Error(`Invalid semantic version comparison: "${leftRaw}" vs "${rightRaw}"`);
  }

  if (left.major !== right.major) return left.major > right.major ? 1 : -1;
  if (left.minor !== right.minor) return left.minor > right.minor ? 1 : -1;
  if (left.patch !== right.patch) return left.patch > right.patch ? 1 : -1;

  const leftHasPre = left.prerelease.length > 0;
  const rightHasPre = right.prerelease.length > 0;
  if (!leftHasPre && !rightHasPre) return 0;
  if (!leftHasPre && rightHasPre) return 1;
  if (leftHasPre && !rightHasPre) return -1;

  const len = Math.max(left.prerelease.length, right.prerelease.length);
  for (let i = 0; i < len; i += 1) {
    const a = left.prerelease[i];
    const b = right.prerelease[i];
    if (a === undefined) return -1;
    if (b === undefined) return 1;
    if (a === b) continue;

    const aNumeric = /^\d+$/.test(a);
    const bNumeric = /^\d+$/.test(b);
    if (aNumeric && bNumeric) {
      const aNum = Number(a);
      const bNum = Number(b);
      if (aNum !== bNum) return aNum > bNum ? 1 : -1;
      continue;
    }
    if (aNumeric !== bNumeric) {
      return aNumeric ? -1 : 1;
    }
    return a < b ? -1 : 1;
  }
  return 0;
}

export function isNewerApkVersion(candidateVersion: string, currentVersion: string): boolean {
  const candidate = parseApkSemver(candidateVersion);
  const current = parseApkSemver(currentVersion);
  if (!candidate || !current) return false;
  return compareApkVersions(candidate.normalized, current.normalized) > 0;
}

function normalizeSha256Hex(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw
    .trim()
    .replace(/^sha256:/i, "")
    .trim()
    .toLowerCase();
  return /^[0-9a-f]{64}$/.test(cleaned) ? cleaned : null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function parseSha256ChecksumText(text: string, assetName: string): string | null {
  if (!text.trim()) return null;
  const escapedAsset = escapeRegExp(assetName);
  const lines = text.split(/\r?\n/);

  for (const line of lines) {
    const hashBeforeName = new RegExp(
      `\\b([0-9a-fA-F]{64})\\b[\\s*]+(?:\\./)?${escapedAsset}\\b`,
      "i",
    ).exec(line);
    if (hashBeforeName?.[1]) {
      return hashBeforeName[1].toLowerCase();
    }

    const nameBeforeHash = new RegExp(
      `${escapedAsset}[^0-9a-fA-F]+(?:sha256\\s*[:=]\\s*)?([0-9a-fA-F]{64})\\b`,
      "i",
    ).exec(line);
    if (nameBeforeHash?.[1]) {
      return nameBeforeHash[1].toLowerCase();
    }
  }

  const singleLine = text.trim();
  const bareHash = /^(?:sha256\s*[:=]\s*)?([0-9a-fA-F]{64})$/i.exec(singleLine);
  if (bareHash?.[1]) {
    return bareHash[1].toLowerCase();
  }

  const labeledHash = /sha-?256\s*[:=]\s*`?([0-9a-fA-F]{64})`?/i.exec(text);
  if (labeledHash?.[1]) {
    return labeledHash[1].toLowerCase();
  }

  return null;
}

function scoreApkAsset(name: string, preferredAbi: string): number {
  const lower = name.toLowerCase();
  let score = 100;
  if (lower.includes("debug")) score -= 60;
  if (lower.includes("unsigned")) score -= 80;
  if (lower.includes("universal")) score += 20;
  if (preferredAbi && lower.includes(preferredAbi.toLowerCase())) score += 35;
  if (lower.includes("arm64")) score += 25;
  if (lower.includes("armeabi")) score += 5;
  if (lower.includes("x86")) score -= 30;
  if (lower.includes("release") || lower.includes("production")) score += 10;
  return score;
}

export function selectAndroidApkAsset(
  rawAssets: ReadonlyArray<GithubReleaseAssetPayload>,
  preferredAbi = "arm64-v8a",
): {
  readonly asset: GithubApkAsset;
  readonly checksumAsset?: GithubChecksumAsset | undefined;
} | null {
  const candidates: Array<{ readonly asset: GithubApkAsset; readonly score: number }> = [];
  const checksumAssets: Array<GithubChecksumAsset> = [];

  for (const item of rawAssets) {
    if (!item || typeof item !== "object") continue;
    const name = typeof item.name === "string" ? item.name.trim() : "";
    const downloadUrl =
      typeof item.browser_download_url === "string" ? item.browser_download_url.trim() : "";
    const sizeBytes = typeof item.size === "number" && Number.isFinite(item.size) ? item.size : 0;
    const contentType =
      typeof item.content_type === "string" ? item.content_type.trim() : "application/octet-stream";

    if (!name || !downloadUrl || sizeBytes <= 0 || !isTrustedGithubDownloadUrl(downloadUrl)) {
      continue;
    }

    const lower = name.toLowerCase();
    if (lower.endsWith(".apk")) {
      candidates.push({
        asset: {
          name,
          downloadUrl,
          sizeBytes,
          contentType,
          digestSha256: normalizeSha256Hex(item.digest) ?? undefined,
        },
        score: scoreApkAsset(name, preferredAbi),
      });
    } else if (
      sizeBytes <= MAX_CHECKSUM_SIDECAR_BYTES &&
      (lower.endsWith(".sha256") ||
        lower.endsWith(".sha256.txt") ||
        lower === "sha256sums" ||
        lower === "sha256sums.txt")
    ) {
      checksumAssets.push({ name, downloadUrl, sizeBytes });
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score || a.asset.name.localeCompare(b.asset.name));
  const best = candidates[0]!.asset;

  const exactChecksum = checksumAssets.find((candidate) =>
    candidate.name.toLowerCase().startsWith(`${best.name.toLowerCase()}.sha256`),
  );
  const fallbackChecksum = checksumAssets.find((candidate) =>
    candidate.name.toLowerCase().includes("sha256"),
  );

  return {
    asset: best,
    checksumAsset: exactChecksum ?? fallbackChecksum,
  };
}

export function parseGithubApkRelease(
  payload: GithubReleasePayload,
  options: {
    readonly includePrereleases?: boolean | undefined;
    readonly preferredAbi?: string | undefined;
  } = {},
): GithubApkReleaseInfo | null {
  if (!payload || typeof payload !== "object") return null;
  if (payload.draft === true) return null;

  const prerelease = payload.prerelease === true;
  if (prerelease && !options.includePrereleases) return null;

  const tagName = typeof payload.tag_name === "string" ? payload.tag_name.trim() : "";
  const parsedSemver = parseApkSemver(tagName);
  if (!parsedSemver) return null;

  const rawAssets = Array.isArray(payload.assets)
    ? (payload.assets as ReadonlyArray<GithubReleaseAssetPayload>)
    : [];
  const selected = selectAndroidApkAsset(rawAssets, options.preferredAbi);
  if (!selected) return null;

  const notes = typeof payload.body === "string" ? payload.body.trim() : "";
  const releaseName =
    typeof payload.name === "string" && payload.name.trim().length > 0
      ? payload.name.trim()
      : tagName;
  const publishedAt =
    typeof payload.published_at === "string" && payload.published_at.trim().length > 0
      ? payload.published_at.trim()
      : null;
  const htmlUrl =
    typeof payload.html_url === "string" && isTrustedGithubDownloadUrl(payload.html_url)
      ? payload.html_url
      : null;

  const expectedSha256 =
    selected.asset.digestSha256 ?? parseSha256ChecksumText(notes, selected.asset.name);

  return {
    tagName,
    version: parsedSemver.normalized,
    releaseName,
    notes,
    publishedAt,
    htmlUrl,
    prerelease,
    asset: selected.asset,
    checksumAsset: selected.checksumAsset,
    expectedSha256,
  };
}

export function selectLatestApkRelease(
  releases: ReadonlyArray<GithubReleasePayload>,
  options: {
    readonly includePrereleases?: boolean | undefined;
    readonly preferredAbi?: string | undefined;
  } = {},
): GithubApkReleaseInfo | null {
  let latest: GithubApkReleaseInfo | null = null;
  for (const payload of releases) {
    const parsed = parseGithubApkRelease(payload, options);
    if (!parsed) continue;
    if (!latest || compareApkVersions(parsed.version, latest.version) > 0) {
      latest = parsed;
    }
  }
  return latest;
}

async function resolveSidecarSha256(
  release: GithubApkReleaseInfo,
  fetchImpl: typeof fetch,
  signal?: AbortSignal | undefined,
): Promise<GithubApkReleaseInfo> {
  if (release.expectedSha256 || !release.checksumAsset) return release;
  try {
    const response = await fetchImpl(release.checksumAsset.downloadUrl, {
      headers: { Accept: "text/plain" },
      signal,
    });
    if (!response.ok) return release;
    const text = await response.text();
    const parsedHash = parseSha256ChecksumText(text, release.asset.name);
    return parsedHash ? { ...release, expectedSha256: parsedHash } : release;
  } catch {
    return release;
  }
}

export async function fetchLatestGithubApkRelease(
  options: FetchGithubApkReleaseOptions = {},
): Promise<GithubApkReleaseInfo | null> {
  const repo = options.repo ?? DEFAULT_GITHUB_APK_REPO;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };

  if (!options.includePrereleases) {
    const latestResponse = await fetchImpl(`${GITHUB_API_BASE}/repos/${repo}/releases/latest`, {
      headers,
      signal: options.signal,
    });
    if (latestResponse.ok) {
      const payload = (await latestResponse.json()) as GithubReleasePayload;
      const parsed = parseGithubApkRelease(payload, options);
      if (parsed) {
        return resolveSidecarSha256(parsed, fetchImpl, options.signal);
      }
    } else if (latestResponse.status !== 404) {
      throw new Error(`GitHub releases request failed (HTTP ${latestResponse.status}).`);
    }
  }

  const listResponse = await fetchImpl(`${GITHUB_API_BASE}/repos/${repo}/releases?per_page=10`, {
    headers,
    signal: options.signal,
  });
  if (listResponse.status === 404) {
    return null;
  }
  if (!listResponse.ok) {
    throw new Error(`GitHub releases list failed (HTTP ${listResponse.status}).`);
  }

  const payloads = (await listResponse.json()) as unknown;
  if (!Array.isArray(payloads)) {
    throw new Error("Unexpected GitHub releases response format.");
  }

  const best = selectLatestApkRelease(payloads as ReadonlyArray<GithubReleasePayload>, options);
  if (!best) return null;
  return resolveSidecarSha256(best, fetchImpl, options.signal);
}
