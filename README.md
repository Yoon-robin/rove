# Rove

A browser by Robin. Windows용 데스크톱 브라우저예요(Electron 45, Chromium 엔진).

- 탭: 고정, 묶음(이름·색·접기), 세로 탭, 나란히 보기, 탭 찾기, 안 쓰는 탭 재우기
- 창 여러 개: 탭을 끌어 떼어 내기·다른 창으로 옮기기, 창마다 다시 켜도 그대로
- 비공개 창: 메모리에만 있는 세션, 기록·권한 답을 남기지 않음
- 광고·추적 막기(Ghostery 엔진), 클릭 추적 꼬리 떼기, GPC
- 사이트마다 권한 묻기·정하기, 화면 공유 고르기, 위험한 파일 묻기
- 읽기 모드(Readability), 화면 속 화면, 맞춤법 검사, 사이트별 확대 기억
- 사이트마다 "창을 내려도 계속": 창을 내리거나 다른 탭을 앞에 둬도 그 사이트의 쪽(쪽이 연 창도)은 보이고 포커스가 있는 채로, 타이머도 그대로 (온라인 강의의 수강 시간)
- 다른 브라우저(Chrome·Edge·Brave·Vivaldi·Opera·Firefox·Zen·LibreWolf)에서 즐겨찾기 가져오기
- Robin 계정: 웹에서 로그인하면 Rove도 같은 계정. 켜면 즐겨찾기와 설정이 기기끼리 같아짐, 로그아웃할 때 이 PC에 남길지 고름
- RobinPass: Vaultwarden(Bitwarden 호환) 서버의 비밀번호를 채우기·저장하기, 인증 코드(TOTP) 목록
- Chrome 확장 프로그램: Chrome 웹 스토어에서 바로 추가, 도구 줄의 확장 단추와 팝업, 확장 메뉴 항목, 옵션·지우기(서랍의 확장 칸), 저절로 업데이트. 보통 창만(비공개 창에는 없음)
- 기본 브라우저 등록, 서명을 확인하는 자동 업데이트

## 설치

[릴리스](https://github.com/Yoon-robin/rove/releases/latest)의 `RoveSetup.exe`([setup/](setup/))를 받아 열어요. 바로가기(바탕화면·시작 메뉴)와 끝나면 켜기를 고르고 설치를 누르면, 최신 zip을 받으며 sha256을 맞춰 보고 `%LOCALAPPDATA%\Rove\app-<버전>`에 풀어, 바탕화면·시작 메뉴에 `Rove.lnk`를 만들어요. 그다음부터는 켤 때 20초 뒤와 6시간마다 새 버전을 찾아요. `latest.json`의 서명이 `config.cjs`의 키와 맞고 zip의 sha256이 맞을 때만 받아요. 받은 버전은 다음에 켤 때 바뀌어요.

Rove는 Windows의 설정 › 앱 › 설치된 앱에 자기를 올려요(관리자 권한 없이 이 사용자 아래). 거기서 제거를 누르면 같은 모양의 지우기 창이 떠요: 켜진 Rove를 닫고 `app-*`·`current`·바로가기·목록 항목을 지우고, 방문 기록·즐겨찾기·로그인은 스위치를 켤 때만 같이 지워요.

## 저장소에서 켜기·묶기

```
npm ci
node tools/lists.cjs   # 광고·추적 목록 → lists.bin (한 번, 저장소에는 안 올림)
npm start
npm run build          # out/Rove-win32-x64/Rove.exe (약 360MB)
```

릴리스는 릴리스 키를 가진 사람만 만들어요. 광고 막기 엔진과 RobinPass 금고를 esbuild로 한 파일씩 묶고, fuse를 켜요(RunAsNode·NODE_OPTIONS·`--inspect` 끔, asar에서만 읽기, 쿠키 암호화). 그다음 zip과 서명한 `latest.json`을 GitHub 릴리스에 올려요.

**내 Rove를 만든다면** `config.cjs`의 시작 페이지·검색·RobinPass 서버를 바꾸고, Ed25519 키를 새로 만들어 공개 키를 `updateKey`에, 업데이트 주소를 내 릴리스로 바꿔요. 이름 Rove와 로고·브랜드 키트(robin의 것)는 다른 이름·모양으로 바꿔 주세요.

## 구조

| 파일 | 무엇 |
| --- | --- |
| `start.cjs` | 가장 먼저 읽는 파일: Chromium이 뜨기 전에 정할 것(폴더, 하나만 켜기, 스위치, `rove://`)과 설정. 나머지는 Chromium이 준비하는 동안 `main.cjs`를 읽어서 |
| `main.cjs` | 창, 탭(WebContentsView), 단축키, 방문 기록·즐겨찾기·내려받기, 권한과 묻기 띠, 위험한 파일, 오류 페이지 |
| `config.cjs` | 시작 페이지, 검색, RobinPass 서버, 업데이트 주소와 릴리스 공개 키 — 내 Rove를 만들 때 바꾸는 곳 |
| `files.cjs` | Rove가 쓰는 작은 파일(기록·즐겨찾기·설정·탭): 디스크에 다 쓴 뒤에 이름을 바꾸고, 못 읽으면 `.broken`으로 치워 두고 지난번 사본 `.bak`으로 되살림. 기록을 지우면 사본도 지움 |
| `boxes.cjs`·`sealed.cjs` | 계정의 다른 Rove에게 잠가 보내는 상자: RobinPass 금고에서 만든 열쇠로 여기서 잠금(서버는 못 읽음), 따로 켜고 끄기, 차례 |
| `open-tabs.cjs` | 다른 Rove에서 열린 탭: 탭 찾기를 열 때 받음 |
| `visits.cjs` | 다른 Rove의 방문 기록: 서랍·주소창·새 탭 타일에 같이 보이고, 지운 것은 모든 기기에서 지움. 받은 것은 `visits.json`(켜져 있을 때만) |
| `account.cjs`·`sync.cjs` | Robin 계정: RobinCloud에 누구로 로그인했는지 묻고(이 브라우저의 쿠키로, 따로 로그인 없음), 사용자가 켜면 즐겨찾기와 설정 몇 가지를 계정과 맞춤. `sync.cjs`는 셈만(무엇을 보내고 무엇을 받을지), `account.cjs`가 보내고 저장함. 서버 주소는 `config.cjs`의 `account`, 비우면 단추가 안 보임 |
| `update.cjs` | 설치 버전 업데이트: `latest.json`의 서명(Ed25519)과 zip의 sha256을 맞춰 본 뒤 옆 폴더에 풀고 `current`를 옮김 |
| `blocker.cjs` | 광고·추적 막기: `lists.bin`을 읽어 `persist:rove`의 요청을 맞춰 봄 |
| `vault.cjs` | RobinPass 금고: 로그인(2단계)·잠금 해제·동기화·저장, 키 만들기와 풀기, 사이트 맞추기, TOTP. 메인 프로세스에서만. 릴리스 때 `tldts`·`hash-wasm`과 함께 한 파일로 묶어요 |
| `extensions.cjs` | Chrome 확장 프로그램: [electron-chrome-extensions](https://github.com/samuelmaddock/electron-browser-shell/tree/master/packages/electron-chrome-extensions)(chrome.* API, 도구 줄의 `<browser-action-list>`)와 [electron-chrome-web-store](https://github.com/samuelmaddock/electron-browser-shell/tree/master/packages/electron-chrome-web-store)(웹 스토어에서 추가·업데이트, 켤 때 불러오기). 설치한 것은 `%LOCALAPPDATA%\Rove\Extensions`. `chrome.tabs`·`chrome.windows`는 `main.cjs`의 `startExtensions()`가 Rove의 탭·창으로 이어요. 릴리스 때 한 파일로 묶고, 두 라이브러리의 preload는 그 옆에 |
| `tools/actions-preload.cjs` | 도구 줄 확장 단추의 preload(`actions.preload.cjs`)를 esbuild로 한 파일로(우리 preload는 샌드박스라 `electron`밖에 못 불러요). 저장소에서 켜면 `main.cjs`가 켤 때 만들고, 릴리스는 묶으면서 |
| `reader.cjs` | 읽기 모드: Readability를 페이지의 따로 떨어진 스크립트 세계(1003)에서 돌려 본문을 받고, 스크립트 없는 `data:` 페이지로 만듦. 릴리스에는 `readability/`에 `Readability.js`·`Readability-readerable.js`·`LICENSE.md` |
| `defaults.cjs` | 기본 브라우저 등록(HKCU, `reg.exe`), 지금 기본인지 |
| `tools/lists.cjs` | 광고·추적 목록 → `lists.bin` (저장소에서 시험하려면 `node tools/lists.cjs` 한 번) |
| `preload.cjs` | 우리 화면 둘에만: `rove.send/ask/on`, 이름이 `rove:`로 시작하는 것만 |
| `ui/index.html`·`ui.js` | 위쪽: 탭 줄, 도구 줄, 묻기 띠, 찾기 줄 |
| `ui/overlay.html`·`overlay.js` | 페이지 위 투명한 층(창 화면이 `window.open`으로 열어 한 프로세스를 같이 씀): 메뉴(광고 막기 스위치), 주소 추천, 서랍(방문 기록·즐겨찾기·내려받기·사이트 권한), RobinPass, 사이트 정보, 화면 공유 고르기 |
| `ui/robin-ui.css`·`icons.js` | robin 브랜드 키트(Mercury)의 CSS와 아이콘 |
| `ui/fonts/` | Pretendard(SIL OFL 1.1, `LICENSE.txt`) |
| `setup/` | 설치 창 `RoveSetup.exe`(C# WPF, Windows에 들어 있는 .NET Framework 4 컴파일러로 `node setup/build.cjs`, 글꼴은 `python setup/font.py`): 최신 GitHub 릴리스를 받아 `%LOCALAPPDATA%\Rove`에 넣고 바로가기를 만듦, 관리자 권한 없음. `--uninstall`이면 지우기 창(설치된 앱의 제거가 `current\RoveSetup.exe --uninstall`을 엶) |
| `install.cmd` | 같은 설치를 창 없이(명령 창) |
| `test/drive.mjs` | 시험 드라이버 |
| `test/setup-flow.mjs` | 설치 창 전체(받기·확인·지우기)를 만들어 낸 릴리스로 임시 폴더에서 시험 |
| `tools/bench.mjs` | 켜는 시간·메모리·손맛 재기(다른 버전·Brave와 번갈아) |
| `tools/look.mjs` | 모든 화면을 상태마다 그림으로 찍기(디자인을 바꾼 뒤 봄) |
| `test/cloud.cjs` | 계정 시험(`account`·`account-sync`·`open-tabs`·`visits`)이 쓰는 RobinCloud: 옆 폴더의 `server/cloud.mjs`를 만들어 낸 회원으로 켬, 없으면 그 시험은 건너뜀 |
| `test/pass-account.cjs` | 시험용 Vaultwarden(https://localhost)에 임시 계정과 항목 둘 만들기(`codes`면 인증 코드 시험용 셋 더) |

- 페이지는 `persist:rove` 세션, 샌드박스. preload는 두 확장 라이브러리의 것뿐이에요(확장의 쪽과 콘텐츠 스크립트에 chrome.* API, chromewebstore.google.com에만 설치 API). `rove://`는 기본 세션에만 있어서 페이지에서는 못 열어요.
- 확장 프로그램이 못 하는 것: Rove의 광고 막기가 Electron의 `webRequest`를 써서 확장의 `chrome.webRequest`는 불리지 않고, `declarativeNetRequest`도 없어요. 그래서 광고 막기 확장은 듣지 않고 Rove 자체 막기가 그 일을 해요. 웹 스토어의 "Chrome으로 전환" 안내(항목 위 띠, Google 막대의 말풍선)는 스토어에서만 CSS로 숨겨요: 스토어 서버는 Chrome만 만들 수 있는 헤더로 진짜 Chrome을 가려서, Rove가 추가할 수 있다고 알려 줄 길이 없어요. `ui/index.html` CSP의 `sha256-…`은 확장 단추 부품의 `<style>`이라, electron-chrome-extensions를 올리면 릴리스 스크립트가 맞는지 봐요.
- 페이지가 보내는 메시지는 없고, `ipcMain`은 보낸 쪽이 우리 두 뷰인지 확인해요.
- 사용자 에이전트에서 `Electron/`·`Rove/`를 빼요(구글 로그인 같은 곳이 막지 않게).
- 권한은 전체 화면·클립보드 쓰기·포인터 잠금·창 배치만 바로 허용, 카메라·마이크·위치·알림·클립보드 읽기·MIDI는 묻기 띠로 묻고(`permissions.json`), 화면 공유는 고르기 창이 권한 물음(`display-capture`, `shareAsked()`)에 답하고, 고른 것을 공유 처리기(`sharing()`, `desktopCapturer`·탭은 `mainFrame`)에 넘겨요. 주소창 자물쇠의 사이트 정보는 `siteInfo`·`setSite`·`clearSite`. "창을 내려도 계속"은 `settings.awake`(사이트 = `tldts` getDomain)·`setAwake`·`keepGoing`: 그 쪽의 `setBackgroundThrottling(false)`, `webContents.debugger`로 `Emulation.setFocusEmulationEnabled`와 새 문서마다 먼저 도는 `SEEN`(보임·포커스 값 고정, visibilitychange·창 blur 막음), 쪽이 연 창은 `popupGoing`.
- 안 쓰는 탭 재우기는 `sleepTab()`(기록 저장 → `close({ waitForBeforeUnload })` → 새 뷰로 바꿈)·`wake()`(`navigationHistory.restore`), 30분(`ROVE_SLEEP_MS`). 사이트별 확대 `settings.zoom`, 즐겨찾기 가져오기 `importSources()`(Firefox 계열은 `places()`, 시험은 `ROVE_IMPORT_ROOT`), 추적 꼬리 떼기·GPC는 `blocker.cjs`의 `clean()`.
- 탭 고정은 `pin()`(고정 칸은 `newTab`·`moveTab`이 지킴), 나란히 보기는 `split`(`splitWith`·`unsplit`·`splitRatio`, `layout()`이 두 뷰를 놓음, 앞 탭 바꾸기는 `focus`·`input-event` mouseDown, 틈 끌기는 겹침 층 `splitdrag`), 읽기 모드는 `read()`·`lookReadable()`(`did-stop-loading`마다).
- 탭 묶음은 `groups`(`groupNew`·`groupAdd`·`groupOut`·`groupSet`·`groupFold`·`ungroup`·`groupClose`, 붙여 두기는 `cluster()`, 이름 카드는 겹침 층 `group`), 세로 탭은 `settings.vertical`·`narrow`(페이지 자리는 `frame()`, 창 단추 줄은 `titleBar()`, 탭 목록은 `#tabs`가 `#tabs-home`과 `#sidelist` 사이를 옮겨 다님).
- 창 여러 개: 창마다 상태(`tabs`·`active`·`split`·`groups`·`closed`…)를 창 객체에 두고, 모듈 변수는 "지금 쓰는 창"을 가리켜요. 들어오는 길(IPC는 `whose(e)`, 탭 이벤트는 `wire()`의 `here()`, 창 이벤트, 메뉴 클릭, `await` 뒤)마다 먼저 `use(창)`. 다른 창에서 할 일은 `within(창, f)`, 모든 창은 `everywhere(f)`, 아무 창의 탭 찾기는 `tabOf(wc)`. 창 만들기 `createWindow({ priv, restore, urls, tab, at })`, 옮기기 `takeTab`·`putTab`·`moveToWindow`, 떼어 내기 `tear(tab, x, y)`(`inStrip`으로 놓을 창). 저장은 보통 창만, 끝낼 때 `keepAll()`.
- 비공개 창: `privateSession()`(메모리 파티션 `rove-private-<시각>`, 막기·권한·내려받기·맞춤법을 같이 붙임), 권한 답은 `privGrants`(`gr()`), 마지막 비공개 창이 닫히면 `endPrivate()`.
- 시험 때(`ROVE_TEST`)는 네이티브 메뉴를 띄우지 않고 `R.lastMenu`에 항목만 남겨요(시험하는 사람 화면에 뜨지 않게).
- 탭 오른쪽 클릭은 네이티브 메뉴(`tabItems()`), 탭 소리는 `audio-state-changed`·`setAudioMuted`, 끌어 옮기기는 `moveTab()`.
- 내려받기는 내려받기 폴더에 바로, 같은 이름이면 `이름 (1).확장자`.
- RobinPass: 금고는 메인 프로세스에만, 서버와는 따로 된 메모리 세션(`rove-pass`)으로만 말해요. 비밀번호는 우리 화면에 가지 않고 페이지의 떨어진 세계(1001)나 클립보드로만, 클립보드는 30초 뒤·닫을 때 지워요. 시험 때만 `ROVE_PASS_SERVER`(https://localhost의 인증서 허용)와 `ROVE_CLIP_MS`.
- 데이터: `%LOCALAPPDATA%\Rove`(`pass.json`, `history.json`, `bookmarks.json`, `downloads.json`, `tabs.json`, `window.json`, `profile\`).

## 시험

```
node test/drive.mjs <steps.mjs>
```

Rove를 `ROVE_TEST=1`로 켜요. 소리 표시를 보려면 `ROVE_TEST_SOUND=1`(전체 음소거를 끔 — 탭을 먼저 음소거하거나 들리지 않는 소리만). 창은 그려지지만 투명도 0이고, 클릭이 통과하고, 작업 표시줄에도 안 나와요. 그래서 진짜 키보드 초점이 없어요. 글쇠가 어디로 가는지는 `ROVE_TEST_FOCUS=1`(화면 밖에서 초점을 진짜로 가짐)로 보고, `node test/all.mjs --focus`는 아무도 PC를 쓰지 않을 때 혼자 돌려요. 소리는 꺼지고, 프로필과 내려받기는 임시 폴더에 두었다가 끝나면 지워요. 시험은 `--inspect`로 메인 프로세스에 붙어서 `globalThis.__rove`(시험 때만 있음)로 움직여요. `R.shot(파일)`은 세 뷰를 한 장으로 합쳐 찍어요.

```js
// steps.mjs
export default [
  { wait: 2500, js: "return R.snapshot()" },
  { js: "R.go('https://example.com/'); return 1" },
  { wait: 2000, js: "return await R.shot('C:/temp/a.png')" },
];
```

`ROVE_START=<주소>`는 첫 탭이고, `ROVE_EXE=<Rove.exe>`면 묶은 exe로 시험해요.

## 라이선스

GPL-3.0만([LICENSE](LICENSE)). Copyright (C) 2026 Yoon-robin. 함께 쓰는 남의 것과 그 라이선스는 [THIRD-PARTY.md](THIRD-PARTY.md)에 있어요.
