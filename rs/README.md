# Rove on Rust (옮기는 중)

Electron 대신 Rust(tao + wry, 화면 엔진은 Windows의 WebView2)로 옮기고 있는 Rove 호스트예요. 2026-12-15에 위험 확인을 마치고 이쪽으로 가기로 했어요(탭 화면 공유는 잃음). 위 막대와 메뉴 상자는 지금 Rove의 `ui/`를 그대로 띄우고, `preload.cjs`가 주던 `rove.send/ask/on`을 같은 이름으로 넣어 줘요. 페이지는 Rove 전용 WebView2 환경에서 열고, `ui/`는 `rove://ui/`에서 나와요(`src/engine.rs`).

```
cd rs
cargo run --release                     # 새 탭으로 시작
cargo run --release -- example.com      # 이 주소로 시작
cargo run --release -- --private        # 비공개 창
cargo test                              # 주소창 해석·단축키 표·저장·기록과 즐겨찾기·추천 시험
node test/smoke.mjs                     # 릴리스 빌드를 소리 끄고 띄워 위 막대를 직접 조작하는 시험
cargo run --release --example scheme    # 옮기기 전 위험 확인(아래 표), 하나씩
```

데이터는 `%LOCALAPPDATA%\Rove-rs`에 따로 둬요(Electron Rove의 `%LOCALAPPDATA%\Rove`와 섞이지 않음).

## 지금 되는 것

- 탭 열기·고르기·닫기·끌어 옮기기, 닫은 탭 다시 열기, 탭 저장과 복원(앞 탭만 깨우고 나머지는 잠든 채로)
- 주소창(주소·검색), 뒤로·앞으로·새로 고침·캐시 없이 새로 고침·멈추기·홈, 새 탭 페이지와 그 검색 칸
- 페이지의 새 창 요청을 새 탭으로, 비공개 창(따로 뜨는 Rove, 탭을 남기지 않음)
- 페이지에서 찾기, 확대(사이트마다 기억), 전체 화면(F11, 페이지의 전체 화면), 소리 끄기, 사이트 아이콘, 개발자 도구
- **(아직 빌드하지 않음, 아래)** 방문 기록과 즐겨찾기(서랍, 찾기, 이름 고치기, 지우기, ☆·Ctrl+D·Ctrl+Shift+D·Ctrl+H·Ctrl+Shift+O), Chrome·Edge·Brave·Vivaldi·Opera 즐겨찾기 가져오기, 주소창 추천과 사이트 이름 마저 채우기, 새 탭의 자주 가는 사이트(×로 빼고 되돌리기). `src/records.rs`, `src/import.rs`
- 단축키: `main.cjs` keyAction 중 위 기능의 것(`src/keys.rs`)
- 메뉴 상자(`ui/overlay.html`을 창 위에 투명하게): ≡ 메뉴, 설정(지난 탭으로 시작), 설정 › 검색엔진(일반 창·비공개 창·주소창 추천), 단축키 목록, 탭 찾기(Ctrl+Shift+A), 인쇄, 페이지 저장

## 아직 없는 것

`main.cjs`의 나머지: Firefox 계열 즐겨찾기 가져오기(SQLite라 의존성이 필요), 내려받기, 사이트 권한·권한 묻기, 광고·추적 막기, 확장, RobinPass, 읽기 모드, 여러 창(Ctrl+N, 창 사이 탭 옮기기), 탭 재우기, 자동 업데이트, 창 테두리 없는 모양, 세로 탭·그룹·분할, 기본 브라우저 등록. 메뉴의 이런 줄은 눌러도 아직 아무 일도 없고, 서랍 위쪽 탭으로 내려받기·사이트·확장에 가면 비어 보여요.

**2026-12-27 기록·즐겨찾기·주소창 추천**: 빌드 도구가 없는 PC에서 써서 `main.rs`·`engine.rs`는 아직 컴파일도 안 해 봤어요. 창과 상관없는 `address`·`store`·`keys`·`import`·`records`는 Rust Playground에서 단위 시험 18개를 통과했어요. 빌드하면 `cargo test`와 `node test/smoke.mjs`(새 항목 포함)부터 돌리고, 통과하면 이 줄과 위의 표시를 지워요.

확인 못 한 것: 단축키를 실제 키보드로 누르는 경로(시험의 CDP 키는 WebView2 AcceleratorKeyPressed로 오지 않아요), 창을 떠날 때 메뉴 상자가 닫히는 것(LostFocus), 사이트 아이콘, F11.

## 옮기기 전 위험 확인 (2026-12-15)

`examples/`의 작은 프로그램이 WebView2에서 직접 해 보고 ok/FAIL을 찍어요. 소리는 꺼져 있고, 데이터는 `%TEMP%\rove-rs-<이름>`에 두었다가 다음 실행 때 비워요.

| 위험 | 프로그램 | 결과 | 옮길 때 할 일 |
|---|---|---|---|
| 창 사이 탭 옮기기 | `move_tab` | 됨 (5/5) | `reparent`로 다시 읽지 않고 옮겨져요. 쓴 글, 스크립트 상태, 포커스가 그대로 남아요. |
| `rove://` 보호 | `scheme` | 됨 (6/6) | 스킴은 직접 만든 WebView2 환경에 등록해요(wry 기본 `http://rove.ui`는 쓰지 않음). 엔진은 웹 페이지의 fetch·XHR만 막고 **iframe·이미지 요청은 Rove까지 보내요.** 그래서 Rove가 요청한 페이지 주소를 보고 403을 줘야 해요. 탭에서 `rove://`로 가는 이동과 서버 302는 Rove가 연 주소만 통과시켜요. |
| 추적 방지(응답 헤더·쿠키) | `tracking` | 됨, 길이 달라짐 (6/6) | `--test-third-party-cookie-phaseout`으로 다른 사이트 쿠키를 막아요. Referrer-Policy는 DevTools Fetch로 응답을 멈춰 고쳐요. 다른 사이트 iframe 안의 요청은 `Target.setAutoAttach`로 붙어서 처리해요. **Fetch에는 Set-Cookie가 보이지 않아요.** 그래서 `WebResourceResponseReceived`에서 읽고, 엔진이 거절한 SameSite=None 쿠키를 `Network.setCookie`로 그 사이트 전용(partitionKey)으로 다시 넣어요. 남은 일: Expires·Max-Age·Domain 옮기기, 사이트를 공개 접미사 목록으로 판정하기, 쿠키가 들어가기 전 아주 잠깐의 틈, 모든 응답을 멈추는 비용 재기. |
| 크롬 확장 | `extensions` | 됨, 빈 곳 있음 (6/6) | 직접 만든 MV3 확장으로 확인했어요. 콘텐츠 스크립트, 서비스 워커, storage, declarativeNetRequest 차단, `chrome.tabs.query`(WebView 하나가 탭 하나), `chrome.tabs.create`(새 창 요청으로 와요)가 돼요. 팝업은 Rove가 `chrome-extension://<id>/popup.html`을 따로 띄워요. **WebView2 확장 API는 추가·제거·켜기·끄기·이름이 전부예요.** 막대 아이콘은 Rove가 manifest에서 읽어야 하고, 배지(숫자)·`setIcon`·`action.onClicked`는 Rove가 알 길이 없어요. 웹 스토어 설치는 CRX를 받아 풀어 폴더로 넣어야 하는데, 남의 확장을 받는 일이라 확인하지 않았어요. |
| 탭 화면 공유 | `screen` | **안 됨** (2/2는 요청 알기·막기만) | `ScreenCaptureStarting`은 허락·막기만 하고 공유 대상을 넘겨줄 수 없어요. 엔진의 선택 창에는 창·전체 화면만 있고 **탭이 없어요**(`SHOT=1`로 띄워 봄). 그래서 지금 Rove처럼 다른 탭을 소리와 함께 공유하는 건 그대로 옮길 수 없어요. 창을 골랐을 때 실제로 넘어가는지는 자동으로 못 봤어요. 자동 선택 플래그를 쓰면 페이지가 멈췄어요. |

## 알아 둘 것

- wry의 사용자 프로토콜은 `rove://ui/x`를 엔진 안에서 `http://rove.ui/x`로 열어 출처가 달라져요. 그래서 쓰지 않고 WebView2 사용자 스킴을 직접 등록해요(위 `scheme`, `src/engine.rs`).
- wry의 `focus()`는 이미 초점이 있는 뷰에서도 잠깐 초점을 뺏었다 돌려줘요. 그래서 메뉴 상자가 열려 있는 동안에는 다시 부르지 않아요(부르면 LostFocus로 상자가 닫혀요).
- 서명이 없는 exe는 Rust여도 Windows 스마트 앱 컨트롤에 막혀요.
- 패키지는 나온 지 2주 지난 버전에 묶어 뒀어요(`Cargo.toml`).
