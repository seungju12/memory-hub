# Privacy Policy / 개인정보처리방침

Last updated: 2026-12-19

Memory Hub is a self-hosted, single-user application. Each deployment is run by its own user, for that user's own data. This policy covers how the app uses Google user data.

## English

**What the app accesses.** The app requests one Google scope, `https://www.googleapis.com/auth/drive.file`. It can only access Drive files that it created itself or that you explicitly open with it. It cannot see the rest of your Drive.

**What it does.** During setup it creates a `memory-hub` folder and an `About Me` Google Doc in your Drive. After that it overwrites that document with a summary of the memories stored in your own Memory Hub database. It does not read the document's contents back.

**What it stores.** An OAuth refresh token, the OAuth client credentials and the document ID, stored as encrypted secrets in your own Cloudflare Workers account.

**Sharing.** Google user data is not sold, used for advertising, used to train AI models, or shared with third parties. Cloudflare hosts the app and its secrets as the infrastructure provider.

**Deletion.** Revoke access at <https://myaccount.google.com/permissions>, then delete the `memory-hub` folder from your Drive and the `GOOGLE_*` secrets from your Cloudflare Worker.

**Contact.** Open an issue in this repository. Issues are public, so do not include personal data.

## 한국어

**접근 범위.** 이 앱은 Google 권한 중 `https://www.googleapis.com/auth/drive.file` 하나만 요청합니다. 앱이 직접 만든 파일이나 사용자가 앱으로 명시적으로 연 파일에만 접근할 수 있고, Drive의 나머지 파일은 볼 수 없습니다.

**하는 일.** 처음 설정할 때 사용자의 Drive에 `memory-hub` 폴더와 `About Me` 문서를 만듭니다. 이후 사용자 본인의 Memory Hub 데이터베이스에 저장된 기억의 요약으로 그 문서를 덮어씁니다. 문서 내용을 다시 읽어 오지는 않습니다.

**저장하는 정보.** OAuth refresh token, OAuth 클라이언트 정보, 문서 ID를 사용자 본인의 Cloudflare Workers 계정에 암호화된 secret으로 저장합니다.

**제공 및 공유.** Google 사용자 데이터를 판매하거나, 광고 또는 AI 모델 학습에 쓰거나, 제3자와 공유하지 않습니다. Cloudflare는 앱과 secret을 호스팅하는 인프라 제공자입니다.

**삭제.** <https://myaccount.google.com/permissions>에서 접근 권한을 해제한 뒤, Drive의 `memory-hub` 폴더와 Cloudflare Worker의 `GOOGLE_*` secret을 삭제하면 됩니다.

**문의.** 이 저장소에 이슈를 등록해 주세요. 이슈는 공개되므로 개인정보를 적지 마세요.
