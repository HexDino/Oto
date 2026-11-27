# Nâng cấp Claude: nhìn bài học và tô đáp án đúng

**Goal:** Khi trang có câu trắc nghiệm, Claude đọc đúng nội dung người đang thấy (chữ + biển báo), rồi tô sáng đáp án đúng trên trang.

**Architecture:** Giữ pipeline hiện tại (DOM → gợi ý → highlight). Bổ sung chụp vùng bài học (`chrome.tabs.captureVisibleTab` + crop), gửi Claude vision khi DOM không đủ. Agent chỉ gọi Claude khi đã chắc đây là câu hỏi, mỗi câu một lần.

**Tech stack:** Chrome MV3, content scripts hiện có, Anthropic Messages API (Haiku chữ / Sonnet ảnh). Không thêm thư viện.

## Không làm

- Không chụp cả màn hình Windows / tab khác.
- Không tự nộp bài, không lách camera / inactivity.
- Không gọi Claude trên slide lý thuyết không có đáp án (tránh cháy token).
- Không OCR riêng (Tesseract): Claude vision thay thế.

## Cách chọn

| Cách | Ưu | Nhược |
|---|---|---|
| A. Luôn chụp màn gửi Claude | Đơn giản, “nhìn như người” | Đắt, chậm, dễ gọi nhầm trên slide lý thuyết |
| B. Chỉ DOM như hiện tại | Rẻ, nhanh | Trượt câu ảnh / DOM lạ; không đúng ý “quét màn” |
| **C. DOM trước, ảnh khi cần (chọn)** | Rẻ với câu chữ; đủ mạnh với biển báo | Phức tạp hơn một chút |

Chọn **C**.

Luồng:

```
Trang đổi
  → scan DOM (câu + A/B/C/D)
  → không giống quiz? dừng, không gọi Claude
  → có quiz:
       chữ rõ, không ảnh lớn  → Haiku (chữ)
       có biển báo / DOM yếu → chụp vùng bài → Sonnet vision
       Haiku < 70%            → hỏi lại Sonnet (+ ảnh nếu có)
  → tô sáng đúng 1 đáp án trên DOM
  → Agent assist: dừng ở tô sáng
     Agent auto: tick thêm ô đó
```

---

## Giai đoạn 0 — Claude phải chạy thật

Không có giai đoạn này thì vision vô nghĩa.

**Files:** `config.js`, `background.js`, `content/00-core.js`, `content/50-agent.js`, `popup/popup.html`, `popup/popup.js`

- [ ] Key Claude nằm trong `config.js` → `keys: ['sk-ant-...']` (user dán, không commit).
- [ ] Sửa lỗi copy: `'Chưa có key trong config.local.js'` → `'Chưa có key trong config.js'`.
- [ ] Khi Agent ≠ `off` và có key: `evaluate()` đi Claude, không rơi local chỉ vì `provider: 'local'`.
- [ ] Default mới: `provider: 'claude'` nếu `config.js` có key; không có key thì local + popup báo rõ.
- [ ] Popup Điều khiển hiện 1 dòng trạng thái Claude: `OK · haiku → sonnet · n key` hoặc `Chưa có key`.
- [ ] Nút **Hỏi Claude** trên Điều khiển (và trong quiz panel nếu đang có câu).

**Xong khi:** Cài đặt → Test Claude ra `OK · … · đáp án A`. Mở câu chữ trên trang, Agent `assist` → popup hiện chữ cái + % · `claude`, đáp án được tô. Tắt key → fallback local, không treo.

---

## Giai đoạn 1 — Nhận quiz EcoTek chắc hơn + tô sáng rõ

**Files:** `content/30-quiz.js`, `content/10-dom.js`, `content/agent.css`, `content/40-hud.js` (nếu bật lại toast)

Odoo eLearning hay bọc đáp án trong `label` / `li` / `.list-group-item`. Cần:

- [ ] Ưu tiên selector site: `.o_wslides_fs_content`, khối quiz Odoo, `input[type=radio]` grouped by `name`.
- [ ] Nếu không có radio nhưng có 2–6 dòng bắt đầu `A.`/`B.`/`1.` ngay dưới câu hỏi → coi là options.
- [ ] Highlight mạnh hơn: viền xanh 2px + nền xanh nhạt + badge `A · 97%` (giữ `eco-suggest`, không phá layout).
- [ ] Popup quiz panel luôn hiện khi `scan()` thành công (HUD đang tắt nên đây là UI chính).

**Xong khi:** Một câu 4 radio trên eco-tek → agent đọc đúng 4 options, tô đúng 1 dòng, popup hiện câu + 4 đáp án. Slide lý thuyết không có radio → không tô lung tung, không gọi Claude.

---

## Giai đoạn 2 — Chụp vùng bài học, gửi vision

Đây là phần “quét màn” thật.

**Files:** `manifest.json`, `background.js`, `content/30-quiz.js` (thêm `grabViewport`), có thể `content/47-capture.js`

Quyền: `host_permissions` domain học đã có. `captureVisibleTab` gọi từ **background**. Content gửi `ECO_CAPTURE_TAB` → worker chụp JPEG quality ~70 → trả data URL.

- [ ] `chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 70 })`.
- [ ] Crop theo bounding box khối bài (`.o_wslides_lesson_content`, `.o_wslides_fs_content`, `main`, fallback viewport). Scale cạnh dài ≤ 1280px.
- [ ] Không chụp HUD/popup extension (nằm ngoài trang / shadow HUD nếu đang tắt thì không sao).
- [ ] Gửi Claude: image block + JSON `{ question, options }` như hiện tại.
- [ ] Dùng vision khi: `useVision` bật **và** (có ảnh ≥ 100×70 **hoặc** `grabImage()` taint/fail **hoặc** Haiku < `escalateBelow`).
- [ ] Cache theo `quiz.signature`: mỗi câu tối đa 1 lần capture + 1 lần Sonnet.
- [ ] Ảnh > ~1.5MB thì giảm quality/scale, không gửi.

**Xong khi:** Câu có biển báo `<img>`: Test trên trang thật, Claude trả đúng chữ cái, highlight đúng dòng. Mở DevTools worker thấy 1 request `/v1/messages` kèm `type: image`. Câu chỉ chữ: không capture (vẫn Haiku).

---

## Giai đoạn 3 — DOM yếu / câu gần như chỉ là ảnh

Khi `scan()` ra options nhưng question rỗng, hoặc options là ảnh không có chữ.

- [ ] Vẫn capture vùng bài.
- [ ] Prompt thêm: đọc chữ trên ảnh, chọn 1 trong options theo đúng thứ tự A, B, C, D; nếu option là hình thì mô tả ngắn rồi chọn.
- [ ] Claude trả `answer` (0-based hoặc `A`–`D`) như cũ — `normalizeAnswer` đã nhận cả hai.
- [ ] Nếu không map được index → không highlight; popup hiện explanation + “không khớp DOM”.
- [ ] Overlay tuyệt đối (tô theo tọa độ trên ảnh) **không làm** ở giai đoạn này — dễ lệch scroll. Chỉ tô node DOM.

**Xong khi:** Câu biển báo, text câu hỏi nằm trong ảnh: vẫn chọn và tô đúng radio/label.

---

## Giai đoạn 4 — Agent ổn định, không đốt tiền

**Files:** `content/50-agent.js`, `content/00-core.js`, popup

- [ ] Agent interval mặc định 2500ms (vision chậm ~2–5s).
- [ ] `busy` chặn chồng request; câu đang evaluate không enqueue lần 2.
- [ ] Signature đã trả lời → bỏ qua kể cả khi DOM mutate nhỏ (toast, countdown).
- [ ] Slide không quiz 10s liên tiếp → không capture.
- [ ] Popup: `Agent: gợi ý · 3 bước · claude` + lastAction.
- [ ] `agentMaxSteps` giữ 200.

**Xong khi:** Ngồi một slide quiz 2 phút: đúng 1 lần gọi Claude. Chuyển câu mới: gọi thêm 1 lần. Slide lý thuyết: 0 lần.

---

## File đụng tới (tóm tắt)

| File | Việc |
|---|---|
| `manifest.json` | version 1.1.0; không cần `<all_urls>` nếu host_permissions đủ cho capture |
| `background.js` | `ECO_CAPTURE_TAB`, prompt vision, message lỗi config.js |
| `config.js` | user dán key |
| `content/00-core.js` | default provider/agentInterval |
| `content/30-quiz.js` | hybrid DOM + capture; highlight |
| `content/47-capture.js` | (mới, nếu tách) crop viewport |
| `content/50-agent.js` | Claude-first, cache, skip non-quiz |
| `content/agent.css` | highlight rõ hơn |
| `popup/*` | trạng thái Claude, Hỏi Claude, ẩn bớt cài đặt thừa nếu còn |

Nếu `captureVisibleTab` bị Chrome chặn vì thiếu gesture: thêm quyền `"tabs"` và match host; fallback `grabImage()` canvas như cũ. Không dùng `desktopCapture` (quét cả màn hình — quá quyền).

---

## Rủi ro cần nhớ

- **Token:** mỗi câu ảnh ~1–2s Haiku hoặc 3–6s Sonnet. Cache bắt buộc.
- **captureVisibleTab** chụp cả tab (kể cả HUD nếu bật). Crop chặt khối bài.
- Ảnh cross-origin: capture tab **không** taint (khác canvas `drawImage`). Đây là lý do dùng capture thay html2canvas.
- Model trả sai index: không tick `auto` nếu confidence < 80; `assist` vẫn tô nhưng badge vàng.
- Trang đổi class Odoo: giữ `scan()` chịu lỗi như `10-dom.js`.

## Thứ tự làm

0 → 1 → 2 → 4 (an toàn chi phí) → 3 (câu ảnh khó).

Không nhảy cóc 3 trước 2. Giai đoạn 0 làm trước mọi thứ.
