# iro-transfer

画面に表示したカラーコードをカメラで読み取り、PCやスマホの間でテキストやファイルを送るツールです。ネットワークは使いません。

- `docs/`: スマホにも追加できるWebアプリ(GitHub Pagesで公開)。一度開けばオフラインで動きます。
- `python3 build.py`: `docs/` と、PC用の単一HTML `iro-transfer.html` を作ります。

初期設定では暗号化しないため、画面を撮影した人は中身を読めます。「暗号化する」を選ぶと、両方の端末で同じ合言葉を使って暗号化します(AES-256-GCM、PBKDF2-SHA256 60万回)。試作段階で、第三者による安全性の検証は受けていません。

コードの生成と解読には [libcimbar](https://github.com/sz3/libcimbar) v0.6.9 (MPL 2.0) を無改変で同梱しています。詳細は `vendor/SOURCE.txt` を参照してください。
