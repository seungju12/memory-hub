# Privacy Policy / 개인정보처리방침

Last updated: 2026-12-22

Memory Hub is a self-hosted, single-user application. Each deployment is run by its own user, for that user's own data. This policy covers how the app uses Google user data.

## English

**What the app accesses.** The app requests one Google scope, `https://www.googleapis.com/auth/drive.file`. It can only access Drive files that it created itself or that you explicitly open with it. It cannot see the rest of your Drive.

**What it does.** During setup it creates a `memory-hub` folder and an `About Me` Google Doc in your Drive. After that it overwrites that document with a summary of the memories stored in your own Memory Hub database. It does not read the document's contents back.

**Optional browser extension.** If you install the extension in `extension/`, it reads the prompts you typed into Gemini from your own Google My Activity page, in your own browser. It sends them only to the Memory Hub address you enter, leaving out prompts that contain your excluded keywords. It does not change or delete your activity.

**What it stores.** An OAuth refresh token, the OAuth client credentials and the document ID, stored as encrypted secrets in your own Cloudflare Workers account. With the extension: your Gemini prompts for up to 7 days, and the facts about you that an AI model hosted by Cloudflare finds in them, which are saved as memories. If you set up backups: encrypted copies of your memories, profile and change history in your own private GitHub repository. Gemini prompts are not backed up.

**Sharing.** Google user data is not sold, used for advertising, used to train AI models, or shared with third parties, except as follows. Cloudflare hosts the app, its database and its AI models. Saved memories are available to the AI assistants and services you connect to your Memory Hub yourself, such as Claude or Notion.

**Deletion.** Revoke access at <https://myaccount.google.com/permissions>, then delete the `memory-hub` folder from your Drive and the `GOOGLE_*` secrets from your Cloudflare Worker. To stop the extension, remove it from your browser. Delete saved memories with the `forget` tool, or delete the database to remove everything. `forget` hides a memory, but it stays in the change history and in earlier backups; delete the database and the backup repository to remove those too.

**Contact.** Open an issue in this repository. Issues are public, so do not include personal data.

## 한국어

**접근 범위.** 이 앱은 Google 권한 중 `https://www.googleapis.com/auth/drive.file` 하나만 요청합니다. 앱이 직접 만든 파일이나 사용자가 앱으로 명시적으로 연 파일에만 접근할 수 있고, Drive의 나머지 파일은 볼 수 없습니다.

**하는 일.** 처음 설정할 때 사용자의 Drive에 `memory-hub` 폴더와 `About Me` 문서를 만듭니다. 이후 사용자 본인의 Memory Hub 데이터베이스에 저장된 기억의 요약으로 그 문서를 덮어씁니다. 문서 내용을 다시 읽어 오지는 않습니다.

**브라우저 확장(선택).** `extension/`의 확장을 설치하면, 사용자 본인의 브라우저에서 본인의 Google 내 활동 페이지에 있는 Gemini 질문을 읽습니다. 제외 키워드가 들어간 질문을 빼고, 사용자가 입력한 Memory Hub 주소로만 보냅니다. 활동 기록을 바꾸거나 삭제하지 않습니다.

**저장하는 정보.** OAuth refresh token, OAuth 클라이언트 정보, 문서 ID를 사용자 본인의 Cloudflare Workers 계정에 암호화된 secret으로 저장합니다. 확장을 쓰면 Gemini 질문을 최대 7일 보관하고, Cloudflare가 호스팅하는 AI 모델이 그 안에서 찾은 사용자에 대한 사실을 기억으로 저장합니다. 백업을 설정하면 기억, 프로필, 변경 이력의 암호화된 사본을 사용자 본인의 private GitHub 저장소에 저장합니다. Gemini 질문은 백업하지 않습니다.

**제공 및 공유.** Google 사용자 데이터를 판매하거나, 광고 또는 AI 모델 학습에 쓰거나, 제3자와 공유하지 않습니다. 다만 Cloudflare가 앱과 데이터베이스, AI 모델을 호스팅하고, 저장된 기억은 사용자가 직접 Memory Hub에 연결한 AI 어시스턴트와 서비스(예: Claude, Notion)에서 쓸 수 있습니다.

**삭제.** <https://myaccount.google.com/permissions>에서 접근 권한을 해제한 뒤, Drive의 `memory-hub` 폴더와 Cloudflare Worker의 `GOOGLE_*` secret을 삭제하면 됩니다. 확장은 브라우저에서 제거하면 멈춥니다. 저장된 기억은 `forget` 도구로 지우거나, 데이터베이스를 삭제해 모두 없앨 수 있습니다. `forget`은 기억을 숨기며, 내용은 변경 이력과 이전 백업에 남습니다. 이것까지 없애려면 데이터베이스와 백업 저장소를 삭제하세요.

**문의.** 이 저장소에 이슈를 등록해 주세요. 이슈는 공개되므로 개인정보를 적지 마세요.
