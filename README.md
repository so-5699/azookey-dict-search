# azooKey辞書検索（GitHub Pages 静的版）

azooKey 本体辞書（かな漢字変換）に特定の単語が含まれているかを調べる、自分用の検索ページです。
Muse のスペース版「azooKey辞書検索」を GitHub Pages でそのまま使えるよう静的化したもので、検索はすべてブラウザの中で行われます（入力した単語が外部に送られることはありません）。

- 対象：表記／読み／両方
- 一致：完全一致／前方一致／部分一致
- 結果には品詞（地名・人名・組織名・一般名詞など）、同じ読みの表記一覧を表示
- azooKey_hotfix_dictionary_storage の追加提案イシューもあわせて照合

## アクセス制限について

GitHub Pages のサイト自体は公開されますが、辞書データはパスワードで暗号化してあります（PBKDF2-HMAC-SHA256 600,000回＋AES-256-GCM）。ページを開いても、パスワードを入れてブラウザ内で復号しない限り検索は使えません。パスワードはこのリポジトリには含まれていません。

## データ

`data/` 配下に置いてあるのは暗号化済みファイルだけです。

- `enc-*.txt`：辞書本体の暗号化データ（Base64、先頭行は復号用のヘッダ）。中身は辞書本体 1,101,826 件・IPADIC 品詞表・メタ情報（と、移行前の追加提案イシュー 2,577 件）を gzip 圧縮して暗号化したもの
- `proposals-enc.txt`：追加提案イシューだけの暗号化データ（同じ暗号化形式）。GitHub Actions が毎朝7時（JST）に取得し直し、変化があった日だけ自動コミットします。ページはこちらの追加提案を優先して使います
- `meta.json`：暗号化シャードの一覧と追加提案の件数・ハッシュ

辞書データの出どころは [azooKey/azooKey_dictionary_storage](https://github.com/azooKey/azooKey_dictionary_storage)（Apache License 2.0、全文は `LICENSE` ファイル）です。出典と変更点は `NOTICE.md` にまとめています。辞書本体はスペース版が取り込んだスナップショットで、追加提案は [azooKey/azooKey_hotfix_dictionary_storage](https://github.com/azooKey/azooKey_hotfix_dictionary_storage) のイシューを毎朝同期します。

## データの再生成

辞書本体はスペース版の `app.db` から作り直せます。平文ファイルはリポジトリに含めないでください。

```sh
python3 build_data.py [app.db のパス]
DICT_PASSPHRASE='...' bun encrypt_data.mjs
```

追加提案だけなら、解錠パスワードを Repository Secret `DICT_PASSPHRASE` に登録しておけば、ワークフロー「追加提案データを更新」（`.github/workflows/update-proposals.yml`）が毎朝自動で更新します。手動実行もできます。Secret が未登録の間は、ワークフローは何も変更せずに警告だけ出して終わります。
