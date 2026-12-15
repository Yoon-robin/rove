# Rove on Rust (시안)

Electron 대신 Rust(tao + wry, 화면 엔진은 Windows의 WebView2)로 만든 Rove 호스트의 첫 시안이에요. 위 막대는 지금 Rove의 `ui/`를 그대로 띄우고, `preload.cjs`가 주던 `rove.send/ask/on`을 같은 이름으로 넣어 줘요.

```
cd rs
cargo run --release                     # 새 탭으로 시작
cargo run --release -- example.com      # 이 주소로 시작
cargo run --release -- --private        # 비공개 창
cargo test                              # 주소창 해석 시험
node test/smoke.mjs                     # 릴리스 빌드를 소리 끄고 띄워 위 막대를 직접 조작하는 시험
```

데이터는 `%LOCALAPPDATA%\Rove-rs`에 따로 둬요(Electron Rove의 `%LOCALAPPDATA%\Rove`와 섞이지 않음).

## 지금 되는 것

탭 열기·고르기·닫기, 주소창(주소·검색), 뒤로·앞으로·새로 고침·멈추기·홈, 새 탭 페이지와 그 검색 칸, 페이지의 새 창 요청을 새 탭으로, 비공개 창.

## 아직 없는 것

`main.cjs`의 나머지 전부: 광고·추적 막기, 확장, RobinPass, 읽기 모드, 내려받기, 권한 묻기, 찾기, 확대, 메뉴 상자(overlay), 기록·즐겨찾기, 단축키, 자동 업데이트, 창 테두리 없는 모양, 세로 탭·그룹·분할.

## 알아 둘 것

- wry는 `rove://ui/x`를 엔진 안에서 `http://rove.ui/x`로 열어요. 주소창에는 `rove://`로 보이지만 출처(origin)는 다르니, 보호 규칙은 WebView2의 사용자 스킴 등록으로 옮겨야 해요.
- 서명이 없는 exe는 Rust여도 Windows 스마트 앱 컨트롤에 막혀요.
- 패키지는 나온 지 2주 지난 버전에 묶어 뒀어요(`Cargo.toml`).
