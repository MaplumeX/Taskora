#!/usr/bin/env node
/**
 * Taskora 发版脚本：统一 bump 全部包的版本号。
 *
 * 用法:
 *   node scripts/release.mjs <x.y.z>
 *
 * 发版流程（脚本只负责第 1 步）:
 *   1. pnpm release <version>
 *   2. 编辑 CHANGELOG.md（Keep a Changelog 格式，桌面专属改动标注 (desktop)）
 *   3. git commit -am "release: v<x.y.z>"
 *   4. git tag v<x.y.z> && git push origin main --tags
 *      tag v<x.y.z> 同时触发 release.yml（推双镜像）、
 *      desktop-release.yml（三平台桌面打包）、android-release.yml
 *      （Android APK 签名构建，GitHub Releases 侧载分发）和
 *      cli-release.yml（发布 @maplume/taskora-cli 到 npm Registry）。
 *
 * 版本载体：
 *   - 根 package.json + 全部子包 package.json（含 desktop / mobile）
 *   - 两个 Tauri 壳的 src-tauri/tauri.conf.json 与 Cargo.toml
 *     （Tauri 打包读的是这两处，不是壳的 package.json，
 *     三处都要 bump，否则打出来的安装包版本号会滞后；
 *     Cargo.lock 由 cargo update 同步，保证 --locked 构建可用）
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 全部子包：共享统一版本号，随 v* tag 发版。 */
const PACKAGES = ['backend', 'frontend', 'api', 'ui', 'shared', 'desktop', 'engine', 'mobile', 'cli'];

/** Tauri 版本载体（tauri.conf.json / Cargo.toml / Cargo.lock）：desktop 与 mobile。 */
const TAURI_DIRS = [
  'packages/desktop/src-tauri',
  'packages/mobile/src-tauri',
].map((dir) => path.join(ROOT, dir));

const USAGE = 'usage: node scripts/release.mjs <x.y.z>';

const [version] = process.argv.slice(2);

if (!version) {
  console.error(USAGE);
  process.exit(1);
}

if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) {
  console.error(`非法版本号: ${version}（期望 x.y.z，可选 -prerelease 后缀）\n${USAGE}`);
  process.exit(1);
}

// 防呆：工作区有未提交改动时不允许 bump，避免把杂物带进发版 commit。
const { execSync } = await import('node:child_process');
const dirty = execSync('git status --porcelain', { cwd: ROOT, encoding: 'utf8' }).trim();
if (dirty) {
  console.error('工作区不干净，请先提交或暂存改动:\n' + dirty);
  process.exit(1);
}

// 防呆：禁止降级（不小于任何版本载体的当前版本）。
function parseSemVer(v) {
  const [core, pre] = v.split('-');
  return { core: core.split('.').map(Number), pre: pre ?? '' };
}

function cmpSemVer(a, b) {
  const pa = parseSemVer(a);
  const pb = parseSemVer(b);
  for (let i = 0; i < 3; i++) {
    if (pa.core[i] !== pb.core[i]) return pa.core[i] - pb.core[i];
  }
  // 同 core 时，正式版 > 预发布版；两个预发布按字典序。
  if (pa.pre === pb.pre) return 0;
  if (pa.pre === '') return 1;
  if (pb.pre === '') return -1;
  return pa.pre < pb.pre ? -1 : 1;
}

const tag = `v${version}`;
console.log(`版本 ${version}，tag: ${tag}\n`);

// 版本检查：全部 package.json + 两个 Tauri 壳的版本载体。
const pkgJsonFiles = ['package.json', ...PACKAGES.map((p) => `packages/${p}/package.json`)];
const currentVersions = Object.fromEntries(
  pkgJsonFiles.map((file) => [file, JSON.parse(readFileSync(path.join(ROOT, file), 'utf8')).version]),
);
for (const dir of TAURI_DIRS) {
  const rel = path.relative(ROOT, dir);
  const tauriConf = JSON.parse(readFileSync(path.join(dir, 'tauri.conf.json'), 'utf8'));
  currentVersions[`${rel}/tauri.conf.json`] = tauriConf.version;
  const cargoVersion = /^version\s*=\s*"(.+)"$/m.exec(
    readFileSync(path.join(dir, 'Cargo.toml'), 'utf8'),
  )?.[1];
  currentVersions[`${rel}/Cargo.toml`] = cargoVersion;
}

for (const [file, current] of Object.entries(currentVersions)) {
  if (!current) {
    console.error(`无法读取 ${file} 的版本号`);
    process.exit(1);
  }
  if (cmpSemVer(version, current) <= 0) {
    console.error(`版本未升级: ${file} 当前 ${current}，新版本 ${version} 必须更大`);
    process.exit(1);
  }
}

// bump 全部 package.json。
for (const file of pkgJsonFiles) {
  const abs = path.join(ROOT, file);
  const pkg = JSON.parse(readFileSync(abs, 'utf8'));
  pkg.version = version;
  writeFileSync(abs, JSON.stringify(pkg, null, 2) + '\n');
  console.log(`  bumped ${file} → ${version}`);
}

// bump Tauri 版本载体（desktop + mobile），只替换 "version" 行，避免重排原有格式。
for (const dir of TAURI_DIRS) {
  const rel = path.relative(ROOT, dir);
  const tauriConfPath = path.join(dir, 'tauri.conf.json');
  writeFileSync(
    tauriConfPath,
    readFileSync(tauriConfPath, 'utf8').replace(
      /^(\s*"version"\s*:\s*").*(",?)$/m,
      `$1${version}$2`,
    ),
  );
  console.log(`  bumped ${rel}/tauri.conf.json → ${version}`);

  const cargoTomlPath = path.join(dir, 'Cargo.toml');
  writeFileSync(
    cargoTomlPath,
    readFileSync(cargoTomlPath, 'utf8').replace(
      /^version\s*=\s*".*"$/m,
      `version = "${version}"`,
    ),
  );
  console.log(`  bumped ${rel}/Cargo.toml → ${version}`);
}

// 同步 Cargo.lock（desktop-release.yml 的 cargo test 用了 --locked，lock 不同步会挂；
// mobile 的 Cargo.lock 已随仓库入库，同样需要同步）。
for (const dir of TAURI_DIRS) {
  const cargoTomlPath = path.join(dir, 'Cargo.toml');
  const lockPath = path.join(dir, 'Cargo.lock');
  if (!existsSync(lockPath)) {
    console.log(`  skipped ${path.relative(ROOT, lockPath)}（尚未生成）`);
    continue;
  }
  const pkgName = /^name\s*=\s*"(.+)"$/m.exec(readFileSync(cargoTomlPath, 'utf8'))?.[1];
  execSync(`cargo update -p ${pkgName} --manifest-path "${cargoTomlPath}"`, {
    cwd: ROOT,
    stdio: 'inherit',
  });
  console.log(`  synced ${path.relative(ROOT, lockPath)} → ${version}`);
}

console.log(`\n下一步:`);
console.log(`  1. 编辑 CHANGELOG.md（桌面专属改动标注 (desktop)）`);
console.log(`  2. git commit -am "release: ${tag}"`);
console.log(`  3. git tag ${tag} && git push origin main --tags`);
