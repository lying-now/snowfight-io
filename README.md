# Snowfight.io 배포 안내

## 구성
- `server.js` + `package.json` : 게임 서버 (Node.js 16 이상). 게임 판정은 전부 서버가 합니다.
- `public/` : 게임 화면(클라이언트). 서버가 직접 서비스하기도 하고, itch.io에 따로 올릴 수도 있습니다.
  - `public/config.js` : itch.io에 올릴 때 서버 주소를 적는 파일
  - `public/audio/` : 배경음악 mp3 3곡

## 1) 내 컴퓨터에서 테스트
```
npm install
npm start
```
브라우저에서 http://localhost:3000 을 엽니다.

## 2) 서버 올리기 (WebSocket을 쓸 수 있는 호스팅이 필요)
1. 이 폴더를 GitHub 저장소로 올립니다. (`node_modules` 는 올리지 않습니다)
2. 호스팅(예: Render의 Web Service)에서 저장소를 연결하고
   - Build Command : `npm install`
   - Start Command : `npm start`
   로 설정합니다. 포트는 호스팅이 `PORT` 환경변수로 알려주며 코드가 자동으로 사용합니다.
   (`render.yaml` 도 들어 있어서 Render의 Blueprint로 바로 만들 수도 있습니다.)
3. 배포가 끝나면 `https://내서버주소` 가 생깁니다. 게임 서버 주소는 `wss://내서버주소` 입니다.
   브라우저에서 `https://내서버주소` 를 열어 게임이 뜨면 서버는 정상입니다.

## 3) itch.io에 올리기
1. `snowfight-itch.zip` 을 풀고 `config.js` 를 열어 서버 주소를 적습니다.
   `window.SNOWFIGHT_SERVER="wss://내서버주소";`
2. 폴더 안의 파일들(`index.html`, `config.js`, `audio` 폴더)을 다시 zip으로 묶습니다.
   **`index.html` 이 zip의 맨 위(최상위)에 있어야 합니다.**
3. itch.io → Create new project
   - Kind of project : **HTML**
   - zip 업로드 후 **This file will be played in the browser** 체크
   - Embed options : Viewport 960×640 정도, **Mobile friendly**, **Fullscreen button** 체크
4. 저장 후 먼저 비공개(Draft)로 두고, 직접 접속해서 입장 · 이동 · 발사 · 소리 · 방 코드를 확인한 뒤 공개합니다.

## 참고
- 방과 점수는 서버 메모리에만 있어서, 서버가 재시작되면 초기화됩니다.
- 게임 화면은 `https` 로 열리므로 서버 주소는 반드시 `wss://` 여야 합니다.
- 배경음악은 입장 버튼을 누르면 시작됩니다. 음악 파일의 라이선스(표기 조건 등)는 직접 확인해 주세요.
