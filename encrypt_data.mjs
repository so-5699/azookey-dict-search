#!/usr/bin/env bun
// data/ の平文一式をパスワードで暗号化し、data/enc-*.txt を作る。
//
// 手順: 平文ファイル群をセンチネル区切りで1本のテキストに連結 → gzip圧縮 →
// PBKDF2-HMAC-SHA256（600,000回）で鍵を導出 → AES-256-GCMで暗号化 →
// Base64化して約3.5MBごとに分割。
//
// enc-*.txt を連結すると先頭行がJSONヘッダ（salt/iv/反復回数）、残りがBase64本文。
// シャードの一覧は data/meta.json（平文）に置く。
// 平文の data/dict-*.txt などはリポジトリに含めない。
//
// 使い方: DICT_PASSPHRASE='...' bun encrypt_data.mjs
// （パスワードは引数ではなく環境変数で渡す）
import { readFileSync, writeFileSync, unlinkSync, globSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = join(HERE, "data");
const ITERATIONS = 600_000;
const SHARD_TARGET = 3_500_000;
const SENTINEL = "\n\u0001FILE:";

const passphrase = process.env.DICT_PASSPHRASE;
if (!passphrase) {
  console.error("環境変数 DICT_PASSPHRASE に解錠パスワードを設定してください");
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(join(DATA, "manifest.json"), "utf8"));
const names = ["manifest.json", "pos.json", "proposals.json", ...manifest.shards];
const parts = names.map((name) => {
  const text = readFileSync(join(DATA, name), "utf8");
  if (text.includes("\u0001")) throw new Error(`${name} にセンチネル文字 U+0001 が含まれています`);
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
const full = JSON.stringify(header) + "\n" + b64(ciphertext);

for (const old of globSync("enc-*.txt", { cwd: DATA })) unlinkSync(join(DATA, old));
const shards = [];
for (let i = 0; i < full.length; i += SHARD_TARGET) {
  const name = `enc-${String(shards.length).padStart(2, "0")}.txt`;
  writeFileSync(join(DATA, name), full.slice(i, i + SHARD_TARGET), "utf8");
  shards.push(name);
}
writeFileSync(join(DATA, "meta.json"), JSON.stringify({ encShards: shards, format: 1 }, null, 1), "utf8");
console.log(`plain=${blob.length} gz=${compressed.length} enc_b64=${full.length} shards=${shards.join(",")}`);
