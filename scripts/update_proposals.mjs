#!/usr/bin/env node
// 追加提案イシュー（azooKey/azooKey_hotfix_dictionary_storage）を全件取得し、
// パスワード暗号化して data/proposals-enc.txt に書き出す。
// GitHub Actions（.github/workflows/update-proposals.yml）から毎朝実行される。
//
// 辞書本体の暗号化バンドル（data/enc-*.txt）とは分離してあり、こちらは
// 追加提案だけを毎日更新する。暗号化形式は辞書本体と同一:
//   センチネル区切りで連結 → gzip → PBKDF2-HMAC-SHA256（600,000回）で
//   鍵導出 → AES-256-GCM → 先頭行JSONヘッダ＋Base64本文。
// 解錠パスワードは環境変数 DICT_PASSPHRASE（Repository Secret）から読む。
// 未設定のときは何も書かずに警告を出して正常終了する（既存データを壊さない）。
// 前回と内容が同じ（data/meta.json の proposalsHash が一致）ときも何も書かない。
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const DATA = join(ROOT, "data");
const ITERATIONS = 600_000;
const SENTINEL = "\n\u0001FILE:";
const ISSUES_URL =
  "https://api.github.com/repos/azooKey/azooKey_hotfix_dictionary_storage/issues" +
  "?state=all&per_page=100&sort=updated&direction=desc";

const passphrase = process.env.DICT_PASSPHRASE;
if (!passphrase) {
  console.log(
    "::warning::Repository Secret DICT_PASSPHRASE が未登録のため、追加提案の更新をスキップしました。" +
      "Settings > Secrets and variables > Actions で登録してください（既存データはそのままです）。",
  );
  process.exit(0);
}

// --- イシュー全件取得（Linkヘッダの next を辿る。PRは除外） ---
async function fetchAllIssues() {
  const headers = {
    accept: "application/vnd.github+json",
    "user-agent": "azookey-dict-search-actions",
  };
  if (process.env.GITHUB_TOKEN) {
    headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  const items = [];
  let url = ISSUES_URL;
  for (let guard = 0; url && guard < 100; guard++) {
    const res = await fetch(url, { headers });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`issues fetch: HTTP ${res.status} ${body.slice(0, 200)}`);
    }
    const page = await res.json();
    for (const it of page) {
      if (!it.pull_request) items.push(it);
    }
    const link = res.headers.get("link") ?? "";
    url = link.match(/<([^>]+)>;\s*rel="next"/)?.[1] ?? null;
  }
  return items;
}

// 単語・読みの抽出はスペース版の同期処理（privileged.ts）と同じ規則。
const clean = (s) => s.replace(/[\t\r\n]+/g, " ").trim();
function toProposal(it) {
  const body = it.body ?? "";
  const wordFromBody = body.match(/単語を入力してください:[ \t]*([^\r\n]+)/)?.[1];
  const rubyFromBody = body.match(/読みを入力してください:[ \t]*([^\r\n]+)/)?.[1];
  const wordFromTitle = it.title.match(/「([^」]+)」/)?.[1];
  const word = clean(wordFromBody ?? wordFromTitle ?? "");
  const ruby = clean(rubyFromBody ?? "");
  return {
    number: it.number,
    title: clean(it.title),
    word: word || null,
    ruby: ruby || null,
    state: it.state === "closed" ? "closed" : "open",
    url: it.html_url,
    createdAt: it.created_at,
    updatedAt: it.updated_at,
  };
}

// --- 暗号化（encrypt_data.mjs と同一形式） ---
async function encryptBundle(files) {
  const parts = files.map(([name, text]) => {
    if (text.includes("\u0001")) throw new Error(`${name} にセンチネル文字が含まれています`);
    return `${name}\n${text}`;
  });
  const blob = new TextEncoder().encode("\u0001FILE:" + parts.join(SENTINEL));
  const compressed = new Uint8Array(
    await new Response(
      new Blob([blob]).stream().pipeThrough(new CompressionStream("gzip")),
    ).arrayBuffer(),
  );
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const baseKey = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"],
  );
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: ITERATIONS, hash: "SHA-256" },
    baseKey, { name: "AES-GCM", length: 256 }, false, ["encrypt"],
  );
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, compressed),
  );
  const b64 = (u8) => Buffer.from(u8).toString("base64");
  const header = {
    v: 1, kdf: "PBKDF2-HMAC-SHA256", iter: ITERATIONS,
    salt: b64(salt), iv: b64(iv), cipher: "AES-256-GCM",
  };
  return JSON.stringify(header) + "\n" + b64(ciphertext);
}

const issues = await fetchAllIssues();
const proposals = issues
  .map(toProposal)
  .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : b.number - a.number));
if (proposals.length < 1000) {
  // 取得が途中で欠けた疑いがあるときは既存データを上書きしない。
  throw new Error(`取得件数が少なすぎます: ${proposals.length}件（既存データは変更していません）`);
}
const openCount = proposals.filter((p) => p.state === "open").length;
const proposalsJson = JSON.stringify(proposals);
const hash = createHash("sha256").update(proposalsJson).digest("hex");

const metaPath = join(DATA, "meta.json");
const meta = JSON.parse(readFileSync(metaPath, "utf8"));
const encPath = join(DATA, "proposals-enc.txt");
if (meta.proposalsHash === hash && existsSync(encPath)) {
  console.log(`追加提案に変化なし（${proposals.length}件、提案中${openCount}件）。コミットしません。`);
  process.exit(0);
}

const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
const proposalsMeta = {
  proposalCount: proposals.length,
  proposalOpenCount: openCount,
  hotfixSyncedAt: now,
  generatedAt: now,
};
const encrypted = await encryptBundle([
  ["proposals.json", proposalsJson],
  ["proposals-meta.json", JSON.stringify(proposalsMeta)],
]);

// ここまで成功してから書き出す（失敗時に既存データを壊さない）。
writeFileSync(encPath, encrypted, "utf8");
meta.format = 2;
meta.proposalsEnc = "proposals-enc.txt";
meta.proposalsHash = hash;
meta.proposalCount = proposals.length;
meta.proposalOpenCount = openCount;
writeFileSync(metaPath, JSON.stringify(meta, null, 1), "utf8");

// README の件数表記を合わせる。
const readmePath = join(ROOT, "README.md");
const readme = readFileSync(readmePath, "utf8");
const updated = readme.replace(
  /追加提案イシュー [\d,]+ ?件/,
  `追加提案イシュー ${proposals.length.toLocaleString("en-US")} 件`,
);
if (updated !== readme) writeFileSync(readmePath, updated, "utf8");

console.log(
  `追加提案を更新: ${proposals.length}件（提案中${openCount}件） enc=${encrypted.length} bytes hash=${hash.slice(0, 12)}`,
);
