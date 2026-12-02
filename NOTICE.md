# 出典と変更点

## 辞書データ（data/dict-*.txt）

- 出典: [azooKey/azooKey_dictionary_storage](https://github.com/azooKey/azooKey_dictionary_storage) リリース v3.1.3-beta.3（commit b96b78357d5697eea1809850aad0a8032995aa65）
- ライセンス: Apache License 2.0（全文は同梱の `LICENSE` ファイルの通り）
- 本リポジトリでの変更点（Apache License 2.0 第4条(b)に基づく明示）:
  - LOUDS形式からテキスト形式（読みヘッダ行＋タブ区切り）へ変換し、複数ファイルに分割した
  - スコアを小数第4位までに丸めた
  - 内容（読み・表記・品詞ID・mid）の追加・削除はしていない

## 品詞表（data/pos.json）

- mecab-ipadic 2.7.0-20070801 の left-id.def に基づく CID→品詞の対応表（元のスペースの実装から引き継いだもの）

## 追加提案データ（data/proposals.json）

- 出典: [azooKey/azooKey_hotfix_dictionary_storage](https://github.com/azooKey/azooKey_hotfix_dictionary_storage) の公開イシュー
- 収録しているのは単語・読み・状態・イシュー番号・URL・日付という事実情報のみで、各件に出典へのリンクを付けている
- このリポジトリにはライセンスファイルが置かれていないため、イシュー本文などの文章は転載していない
