# 🧠 ST-BME — Plugin ký ức biểu đồ SillyTavern

> **Hãy để AI thực sự ghi nhớ câu chuyện của bạn.**
>
> ST-BME tự động trích xuất các nhân vật, sự kiện, địa điểm, mối quan hệ rải rác trong cuộc trò chuyện thành biểu đồ ký ức, gợi nhớ chính xác trước vòng tạo tiếp theo, giúp các nhân vật RP dài hạn không còn bị "mất trí nhớ".

---

## ✨ Nó có thể làm gì

- 🧩 **Trích xuất tự động** — Sau mỗi lần AI trả lời, trích xuất các ký ức có cấu trúc như trạng thái nhân vật, sự kiện, địa điểm, quy tắc, cốt truyện chính từ ngữ cảnh
- 🔍 **Gợi nhớ thông minh** — Tự động truy xuất các ký ức liên quan nhất dựa trên cuộc trò chuyện hiện tại trước khi tạo, chèn vào prompt
- 🌐 **Trực quan hóa biểu đồ** — Tích hợp bảng điều khiển biểu đồ hướng lực, xem trực quan mối quan hệ giữa các nút ký ức
- 🎨 **4 bộ chủ đề màu sắc** — Crimson Synth / Neon Cyan / Amber Console / Violet Haze
- 📱 **Tương thích điện thoại** — Tab Bar ở dưới cùng + bố cục tối giản, có thể sử dụng trên điện thoại
- 🔄 **An toàn lịch sử** — Tự động khôi phục khi xóa tầng, chỉnh sửa, chuyển swipe, không để lại ký ức bẩn
- 📦 **Không sửa đổi bản gốc SillyTavern** — Tiện ích mở rộng của bên thứ ba thuần túy, cài đặt là dùng ngay

---

## 🧭 Nó hoạt động như thế nào

Toàn bộ plugin có thể được chia thành ba việc: **Ghi** (biến cuộc trò chuyện thành ký ức), **Đọc** (gửi ký ức trở lại cho AI), **An toàn** (có thể khôi phục nếu có sự cố).

```mermaid
flowchart LR
    subgraph 写入["✏️ Ghi: Trò chuyện → Ký ức"]
        A["AI đã trả lời một tin nhắn"] --> B["Trình trích xuất đọc vài vòng trò chuyện gần đây"]
        B --> C["Để LLM nhận diện nhân vật/sự kiện/địa điểm, v.v."]
        C --> D["So sánh với ký ức hiện có, loại bỏ trùng lặp hoặc cập nhật"]
        D --> E["Ghi vào biểu đồ + Đồng bộ vector"]
    end

    subgraph 读取["🔍 Đọc: Ký ức → Chèn vào"]
        F["Người dùng chuẩn bị gửi tin nhắn tiếp theo"] --> G["Sử dụng tìm kiếm vector để tìm ký ức liên quan"]
        G --> H["Khuếch tán dọc theo mạng lưới quan hệ, khám phá các liên kết"]
        H --> I["Chấm điểm hỗn hợp và sắp xếp"]
        I --> J["Định dạng sau đó chèn vào prompt"]
    end

    subgraph 安全["🛡️ An toàn: Thay đổi lịch sử → Khôi phục"]
        K["Người dùng xóa tầng/chỉnh sửa/chuyển swipe"] --> L["Phát hiện những tầng nào đã thay đổi"]
        L --> M["Khôi phục các ký ức và vector bị ảnh hưởng"]
        M --> N["Trích xuất lại từ điểm thay đổi"]
    end

    E -.-> F
    N -.-> E
```

### Giai đoạn ghi (Trò chuyện → Ký ức)

Sau mỗi lần AI trả lời, plugin sẽ đóng gói vài vòng trò chuyện gần đây và gửi cho LLM (có thể là cùng một mô hình bạn dùng để trò chuyện, hoặc cấu hình riêng một cái), để nó nhận diện "những nhân vật nào đã xuất hiện trong cuộc trò chuyện này, chuyện gì đã xảy ra, ở đâu, có quy tắc mới nào không", v.v.

Kết quả nhận diện không được nhét trực tiếp vào — plugin trước tiên sẽ so sánh với ký ức hiện có (thông qua tìm kiếm vector để tìm những cái tương tự), nếu đã có thì cập nhật, nếu là nội dung thực sự mới thì mới tạo.

Sau khi ghi, nó cũng có thể kích hoạt một số xử lý tiếp theo:
- **Nén** — Quá nhiều ký ức sự kiện tương tự sẽ được hợp nhất
- **Tiến hóa** — Thông tin mới sẽ ảnh hưởng đến sự hiểu biết về ký ức cũ (ví dụ: "hóa ra lúc đó anh ta đang diễn kịch")
- **Tóm tắt** — Tự động tạo bản tóm tắt "chuyện gì đã xảy ra trước đó"
- **Lãng quên** — Ký ức lâu không được sử dụng sẽ bị giảm mức độ ưu tiên

### Giai đoạn đọc (Ký ức → Chèn vào)

Khi bạn chuẩn bị gửi tin nhắn tiếp theo, plugin sẽ thực hiện một vòng "gợi nhớ" trước khi AI tạo:

1. **Tìm kiếm vector** — Dựa trên nội dung trò chuyện hiện tại, sử dụng Embedding để tìm ký ức có ngữ nghĩa liên quan nhất
2. **Khuếch tán biểu đồ** — Sau khi tìm thấy ký ức liên quan, khuếch tán ra ngoài dọc theo các mối quan hệ (ví dụ: một nhân vật tham gia vào một sự kiện, sự kiện đó xảy ra ở một địa điểm...)
3. **Chấm điểm hỗn hợp** — Sắp xếp tổng hợp độ tương tự vector, năng lượng khuếch tán biểu đồ, độ quan trọng của nút, thời gian cũ mới
4. **Định dạng chèn vào** — Chọn ra các ký ức lọt vào vòng chung kết, phân loại và sắp xếp rồi chèn vào prompt

Nội dung chèn vào được chia thành hai lớp:
- **Lớp thường trực** — Quy tắc, tóm tắt, cốt truyện chính luôn cần thiết
- **Lớp động** — Được gợi nhớ dựa trên ngữ cảnh trò chuyện hiện tại

### Cơ chế an toàn (Thay đổi lịch sử → Khôi phục)

Đây là vấn đề mà nhiều plugin ký ức bỏ qua: nếu người dùng xóa một tin nhắn, chỉnh sửa nội dung hoặc chuyển swipe, ký ức đã được trích xuất dựa trên tin nhắn đó sẽ trở nên "bẩn".

Cách xử lý của ST-BME là:
1. Tính toán hash (dấu vân tay) cho mỗi tin nhắn đã xử lý
2. Phát hiện hash thay đổi → Tìm vị trí bị ảnh hưởng sớm nhất
3. Khôi phục toàn bộ ký ức và vector được tạo ra sau đó
4. Chạy lại quy trình trích xuất từ điểm thay đổi

Nếu nhật ký khôi phục bị hỏng, nó sẽ thoái hóa thành tái tạo toàn bộ — chậm hơn một chút nhưng đảm bảo tính chính xác.

---

## 🚀 Cài đặt

### Phương pháp 1: Cài đặt qua tiện ích mở rộng SillyTavern

1. Mở SillyTavern → Tiện ích mở rộng → Cài đặt tiện ích mở rộng
2. Nhập địa chỉ kho lưu trữ:
   ```
   https://github.com/Youzini-afk/ST-Bionic-Memory-Ecology
   ```
   Lưu ý: Vui lòng dán địa chỉ gốc của kho lưu trữ, không sử dụng địa chỉ trang con GitHub như `/graphs/code-frequency`.
3. Làm mới trang

### Phương pháp 2: Cài đặt thủ công

```bash
cd SillyTavern/data/default-user/extensions/third-party
git clone https://github.com/Youzini-afk/ST-Bionic-Memory-Ecology.git st-bme
```

Chỉ cần khởi động lại SillyTavern.

---

## ⚡ Bắt đầu nhanh

1. **Mở bảng điều khiển** — Góc trên bên trái ≡ Menu →「🧠 Biểu đồ ký ức」
2. **Bật plugin** — Vào「Cấu hình → Công tắc tính năng」của bảng điều khiển, bật Ký ức tự động ST-BME
3. **Cấu hình Embedding** — Vào「Cấu hình → Cấu hình API」, chọn chế độ vector và điền mô hình
4. **Bắt đầu trò chuyện** — Trò chuyện bình thường với nhân vật, plugin sẽ tự động trích xuất và gợi nhớ ở chế độ nền

> **Cấu hình tối thiểu:** Chỉ cần chọn "Bật" là có thể chạy. Mặc định sẽ sử dụng lại mô hình trò chuyện hiện tại của bạn để trích xuất.

---

## 📝 Loại ký ức

Plugin sẽ phân tích cuộc trò chuyện thành các loại nút ký ức sau:

| Loại | Mô tả | Ví dụ |
|------|------|------|
| 🧑 Nhân vật | Trạng thái hiện tại, tính cách, thay đổi ngoại hình của nhân vật | "Tiểu Minh bị cảm vì dầm mưa" |
| ⚡ Sự kiện | Những việc đã xảy ra | "Lời tỏ tình bên bờ sông" |
| 📍 Địa điểm | Trạng thái địa điểm | "Phòng thí nghiệm bỏ hoang, cửa đã bị khóa" |
| 📌 Quy tắc | Thiết lập thế giới quan, ràng buộc | "Phép thuật sẽ tiêu hao sinh lực" |
| 🧵 Cốt truyện chính | Tuyến nhiệm vụ/tuyến cốt truyện | "Tìm kiếm sợi dây chuyền bị mất" |
| 📜 Tóm tắt | Văn bản tóm tắt diễn biến tự động tạo | — |
| 💭 Phản tư | Tóm tắt quy luật dài hạn | "Họ thường trò chuyện dưới ánh hoàng hôn" |

Giữa các nút này cũng sẽ thiết lập mối quan hệ (tham gia, xảy ra tại, thúc đẩy, mâu thuẫn, cập nhật, v.v.), tạo thành một mạng lưới ký ức hoàn chỉnh.

---

## 🔧 Hướng dẫn cài đặt

### LLM ký ức

Mô hình được sử dụng cho các tác vụ như trích xuất, nén, tiến hóa, tóm tắt, v.v.

- **Để trống** → Sử dụng lại mô hình trò chuyện hiện tại của SillyTavern (cấu hình đơn giản nhất)
- **Điền vào** → Bạn có thể chỉ định một mô hình tương thích OpenAI độc lập chuyên xử lý ký ức

### Embedding (Tìm kiếm vector)

Tìm kiếm vector là chìa khóa của "gợi nhớ thông minh". Hỗ trợ hai chế độ:

#### Chế độ backend (Khuyến nghị)

Sử dụng API vector của backend SillyTavern, ổn định nhất:

- Hỗ trợ OpenAI / Cohere / Mistral / Ollama / LlamaCpp / vLLM, v.v.
- Chọn「Nguồn vector backend」trong bảng điều khiển cài đặt, điền tên mô hình là được
- Không cần điền API Key riêng, sử dụng lại cái đã có của SillyTavern

#### Chế độ kết nối trực tiếp

Nếu bạn cần dịch vụ Embedding hoàn toàn độc lập (ví dụ: nguồn mà backend SillyTavern không hỗ trợ):

- Điền địa chỉ API Embedding, Key, Model
- Plugin trực tiếp yêu cầu dịch vụ Embedding của bạn
- Chú ý vấn đề cross-domain của trình duyệt (CORS)

> **Sau khi chuyển đổi chế độ/mô hình vector, khuyên bạn nên nhấp vào "Tái tạo vector" một lần.**

### Cài đặt trích xuất

| Cài đặt | Mặc định | Mô tả |
|------|------|------|
| Trích xuất mỗi N câu trả lời | 1 | Thực hiện trích xuất sau mỗi vài câu trả lời của AI |
| Số lượt ngữ cảnh trích xuất | 2 | Nhìn lại vài vòng trò chuyện khi trích xuất |
| Bật đối chiếu lân cận | Bật | So sánh với ký ức hiện có trước khi ghi, tránh lặp lại |
| Bật tiến hóa ký ức | Bật | Ký ức mới sẽ ảnh hưởng đến sự hiểu biết về ký ức cũ |
| Bật tóm tắt tự động | Bật | Định kỳ tạo văn bản tóm tắt diễn biến |
| Bật phản tư | Tắt | Để AI tóm tắt các mô hình dài hạn |
| Bật chủ động lãng quên | Bật | Ký ức quá lâu không dùng sẽ bị giảm mức độ ưu tiên |

### Cài đặt gợi nhớ

| Cài đặt | Mặc định | Mô tả |
|------|------|------|
| Số lượt ngữ cảnh trích xuất | 2 | Ngữ cảnh trích xuất tính theo vòng, thường tương đương với việc bù thêm 4 tầng tin nhắn thông thường về phía trước |
| Lọc trước vector Top-K | 20 | Giữ lại tối đa bao nhiêu ứng viên trong giai đoạn lọc trước vector |
| Nhóm ứng viên tinh chỉnh LLM | 30 | Kích thước nhóm ứng viên trước khi vào giai đoạn xếp hạng tinh chỉnh LLM |
| Giới hạn lựa chọn cuối cùng LLM | 8 | Giữ lại tối đa bao nhiêu ký ức sau khi xếp hạng tinh chỉnh LLM |
| Khuếch tán biểu đồ Top-K | 100 | Giữ lại tối đa bao nhiêu ứng viên trong giai đoạn khuếch tán biểu đồ |
| Độ sâu chèn | 9999 | Hiện tại sử dụng IN_CHAT@Depth, giá trị càng lớn chèn càng về phía trước |
| Ước tính Token | — | Ước tính token của nội dung chèn vào (chỉ dùng để hiển thị, phiên bản hiện tại không bắt buộc cắt xén) |

---

## 🖥️ Bảng điều khiển

Nhấp vào「🧠 Biểu đồ ký ức」từ menu ≡ ở góc trên bên trái để mở bảng điều khiển.

### Tab Tổng quan
- Dữ liệu thống kê (nút hoạt động, cạnh, số lượng lưu trữ, tỷ lệ phân mảnh)
- Trạng thái hoạt động (ID trò chuyện, trạng thái vector, trạng thái lịch sử)
- Ký ức trích xuất / gợi nhớ gần đây

### Tab Ký ức
- Tìm kiếm và lọc các nút ký ức
- Nhấp vào nút để xem chi tiết
- Hỗ trợ lọc theo loại

### Tab Chèn vào
- Xem trước nội dung chèn vào hiện tại
- Xem mức tiêu thụ token

### Tab Thao tác
- Trích xuất thủ công — Trích xuất ngay từ cuộc trò chuyện hiện tại
- Nén thủ công — Hợp nhất các ký ức trùng lặp/lỗi thời
- Thực thi lãng quên — Chủ động hạ cấp các ký ức có giá trị thấp
- Cập nhật tóm tắt — Tạo lại văn bản tóm tắt diễn biến
- Xuất / Nhập biểu đồ
- Tái tạo biểu đồ — Trích xuất lại toàn bộ ký ức từ cuộc trò chuyện hiện tại
- Tái tạo vector — Tái tạo toàn bộ chỉ mục vector
- Ép buộc tiến hóa — Để ký ức mới ảnh hưởng đến ký ức cũ

### Tab Cấu hình
Trang cấu hình hiện là một không gian làm việc hoàn chỉnh, được chia thành 5 trang con:
- Cấu hình API
- Công tắc tính năng
- Thông số chi tiết
- Prompt hệ thống
- Giao diện bảng điều khiển

Phiên bản máy tính để bàn sẽ hiển thị điều hướng con dọc ở bên trái, biểu mẫu cấu hình phiên bản rộng ở bên phải; phiên bản di động được đổi thành chuyển đổi trang con ngang ở trên cùng.
Quy trình truy xuất hiện có thể được cấu hình riêng biệt cho lọc trước vector, khuếch tán biểu đồ, chấm điểm hỗn hợp và xếp hạng tinh chỉnh LLM.
Độ sâu chèn sử dụng ngữ nghĩa `IN_CHAT@Depth`, mặc định `9999` có nghĩa là chèn càng về phía trước càng tốt, giảm cảm giác kiểm soát trực tiếp đối với vài tầng trò chuyện gần đây.

### Trực quan hóa biểu đồ
Khu vực lớn bên phải của phiên bản máy tính để bàn hiển thị biểu đồ hướng lực, các nút có thể được kéo, thu phóng, nhấp để xem chi tiết. Hỗ trợ chuyển đổi 4 bộ chủ đề màu sắc.

---

## 🔄 An toàn lịch sử

Đây là một trong những tính năng quan trọng nhất.

Khi bạn thực hiện các thao tác sau trong SillyTavern:
- Xóa một tin nhắn
- Chỉnh sửa một tin nhắn
- Chuyển swipe

Plugin sẽ tự động phát hiện lịch sử đã thay đổi, sau đó:

1. **Dừng lỗ** — Dừng tiến trình hiện tại, xóa các chèn vào có thể không hợp lệ
2. **Khôi phục** — Tìm lô bị ảnh hưởng, xóa các ký ức và vector liên quan
3. **Khôi phục** — Trích xuất lại từ điểm thay đổi

Bằng cách này, bạn không phải lo lắng về vấn đề "đã thay đổi lịch sử nhưng ký ức vẫn giữ nội dung sai".

---

## 📋 Tra cứu nhanh thao tác thủ công

| Thao tác | Mô tả |
|------|------|
| Trích xuất thủ công | Không đợi kích hoạt tự động, trích xuất ngay cuộc trò chuyện hiện tại |
| Nén thủ công | Hợp nhất các sự kiện trùng lặp/dư thừa |
| Thực thi lãng quên | Giảm mức độ ưu tiên của các ký ức lâu không sử dụng |
| Cập nhật tóm tắt | Tạo lại văn bản tóm tắt diễn biến toàn cục |
| Xuất biểu đồ | Tải xuống JSON biểu đồ hiện tại (không bao gồm vector) |
| Nhập biểu đồ | Nhập tệp biểu đồ (cần tái tạo vector sau khi nhập) |
| Tái tạo biểu đồ | ⚠️ Xóa biểu đồ hiện có, trích xuất lại từ lịch sử trò chuyện |
| Tái tạo vector | Tái tạo chỉ mục vector của tất cả các nút |
| Tái tạo vector theo phạm vi | Chỉ tái tạo vector trong phạm vi tầng được chỉ định |
| Ép buộc tiến hóa | Để ký ức mới ảnh hưởng sâu sắc đến nhận thức ký ức cũ |

---

## 🏗️ Tham khảo cho nhà phát triển

### Cấu trúc tệp

```
ST-BME/
├── index.js           # Lối vào chính: Ràng buộc sự kiện, điều phối quy trình, khôi phục lịch sử
├── bme-db.js          # Lớp lưu trữ liên tục IndexedDB (Dexie) (Lưu trữ chính cục bộ)
├── bme-sync.js        # Đồng bộ hóa đa thiết bị (Bản sao /user/files/ + Hợp nhất)
├── bme-chat-manager.js# Quản lý vòng đời chatId -> BmeDatabase
├── lib/dexie.min.js   # Dexie được cung cấp (Tải chèn động phía trình duyệt)
├── graph.js           # Mô hình dữ liệu biểu đồ, tuần tự hóa, di chuyển phiên bản
├── extractor.js       # Trích xuất ký ức, tóm tắt, phản tư
├── retriever.js       # Ứng viên vector, khuếch tán biểu đồ, chấm điểm hỗn hợp, gợi nhớ
├── injector.js        # Định dạng chèn vào kết quả gợi nhớ
├── runtime-state.js   # Trạng thái thời gian chạy: Hash tầng, đánh dấu dirty, nhật ký khôi phục
├── recall-persistence.js # Bản ghi gợi nhớ liên tục (message.extra.bme_recall, không đổi)
├── recall-message-ui.js # UI thẻ gợi nhớ cấp tin nhắn (Kết xuất đồ thị con + Chỉnh sửa thanh bên, không đổi)
├── vector-index.js    # Quản lý chỉ mục vector (Chế độ kép backend / direct)
├── embedding.js       # Đóng gói API Embedding kết nối trực tiếp
├── llm.js             # Đóng gói yêu cầu LLM ký ức
├── compressor.js      # Nén phân cấp và lãng quên
├── diffusion.js       # Thuật toán khuếch tán biểu đồ
├── dynamics.js        # Điều chỉnh động (Suy giảm độ quan trọng, v.v.)
├── schema.js          # Định nghĩa loại nút
├── themes.js          # 4 bộ chủ đề màu sắc
├── graph-renderer.js  # Trình kết xuất biểu đồ hướng lực Canvas
├── panel.js           # Logic tương tác bảng điều khiển
├── panel.html         # Mẫu HTML bảng điều khiển
├── style.css          # Toàn bộ kiểu dáng
├── manifest.json      # Danh sách tiện ích mở rộng SillyTavern
└── tests/             # Tập lệnh kiểm tra
```

### Lưu trữ dữ liệu

- **Lưu trữ chính biểu đồ (Ưu tiên cục bộ)** → `IndexedDB` (Dexie)
  - Tên DB cố định: `STBME_{chatId}`
  - Đường dẫn đọc chính khi chạy: Ưu tiên IndexedDB
- **Bản sao đồng bộ hóa đa thiết bị** → API tệp SillyTavern `/user/files/`
  - Tên tệp cố định: `ST-BME_sync_{sanitizedChatId}.json`
  - Hợp nhất xung đột: `updatedAt` mới hơn sẽ thắng; tombstone `deletedAt` ưu tiên; `lastProcessedFloor/extractionCount` lấy `max`
  - `meta` là trường đầu tiên cấp cao nhất của JSON đồng bộ, `revision` tăng đơn điệu trong toàn bộ quá trình
- **Dự phòng tương thích (Cửa sổ di chuyển)** → `chat_metadata.st_bme_graph`
  - Chỉ được sử dụng cho khả năng tương thích và di chuyển legacy, không còn là đường dẫn chính
- **Bia mộ (tombstones)** → Thời gian lưu giữ cố định 30 ngày
- **Cài đặt plugin** → `extension_settings.st_bme` của SillyTavern
- **Chỉ mục vector** → Chế độ backend sử dụng API SillyTavern; Chế độ kết nối trực tiếp tồn tại trong nút
- **Chèn vào gợi nhớ liên tục (Không đổi)** → `chat[x].extra.bme_recall` (Cấp tin nhắn)

### Chiến lược di chuyển tương thích (legacy metadata -> IndexedDB)

- Kích hoạt: Sau khi tải/chuyển đổi trò chuyện, nếu `STBME_{chatId}` mục tiêu trống và tồn tại biểu đồ `chat_metadata` legacy
- Hành vi: Tự động di chuyển một lần sang IndexedDB và ngay lập tức cố gắng đồng bộ hóa với `/user/files/`
- Tính lũy đẳng:
  - Nếu `migrationCompletedAt > 0`, bỏ qua
  - Nếu IndexedDB không trống, bỏ qua
- Bản ghi di chuyển:
  - `migrationCompletedAt`
  - `migrationSource` (Mặc định `chat_metadata`)
  - `legacyRetentionUntil` (30 ngày)

### Gắn kết sự kiện

| Sự kiện SillyTavern | Làm gì |
|---|---|
| `CHAT_CHANGED` | Ưu tiên tải IndexedDB + Đồng bộ hóa tự động |
| `GENERATION_AFTER_COMMANDS` | Trích xuất ký ức sau khi AI trả lời |
| `GENERATE_BEFORE_COMBINE_PROMPTS` | Gợi nhớ và chèn vào trước khi tạo |
| `MESSAGE_RECEIVED` | Kích hoạt lưu trữ liên tục biểu đồ (Ghi chính IndexedDB) |
| Xóa / Chỉnh sửa / Swipe | Kích hoạt phát hiện và khôi phục thay đổi lịch sử |

### Quy trình gợi nhớ

```
Đầu vào của người dùng → Lọc trước vector → Khuếch tán biểu đồ → Chấm điểm hỗn hợp → [Tùy chọn Xếp hạng tinh chỉnh LLM] → Tái tạo cảnh → Chèn vào theo nhóm
```

### Định dạng chèn vào

Kết quả gợi nhớ được chia thành hai lớp chèn vào:

- **Core** (Thường trực): Quy tắc, tóm tắt, cốt truyện chính
- **Recalled** (Động): Gợi nhớ dựa trên cuộc trò chuyện hiện tại

Trong mỗi lớp được chia thành các nhóm theo mục đích: Trạng thái hiện tại / Sự kiện tình huống / Điểm neo phản tư / Ràng buộc quy tắc.

### Chèn vào gợi nhớ liên tục (`message.extra.bme_recall`)

Bắt đầu từ phiên bản này, chèn vào gợi nhớ hỗ trợ lưu trữ liên tục cấp tin nhắn, được lưu trữ ở tầng người dùng tương ứng:

- Đường dẫn: `chat[x].extra.bme_recall`
- Các trường chính:
  - `version`
  - `injectionText`
  - `selectedNodeIds`
  - `recallInput`
  - `recallSource`
  - `hookName`
  - `tokenEstimate`
  - `createdAt` / `updatedAt`
  - `generationCount` (**Chỉ** tăng khi chèn vào liên tục này thực sự được sử dụng làm dự phòng tạo)
  - `manuallyEdited` (Chỉ cho biết nguồn có phải là chỉnh sửa thủ công hay không)

Mức độ ưu tiên chèn vào (Tránh chèn vào kép):

1. **Vòng này có gợi nhớ mới thành công**: Chỉ sử dụng chèn vào gợi nhớ mới (chèn vào tạm thời) và ghi đè lên `bme_recall` của tầng người dùng mục tiêu.
2. **Vòng này không có kết quả gợi nhớ mới**: Chỉ đọc `bme_recall` từ "tầng người dùng tương ứng với lần tạo hiện tại" làm chèn vào dự phòng.
3. **Cả hai đều không có**: Xóa chèn vào.

> `manuallyEdited` không tham gia vào đánh giá mức độ ưu tiên, sẽ không buộc ghi đè gợi nhớ hệ thống.

UI cấp tin nhắn:

- Tin nhắn người dùng có `bme_recall` sẽ hiển thị thẻ nội tuyến (bao gồm tin nhắn người dùng + 🧠 mục gợi nhớ + huy hiệu số lượng ký ức).
- Điều kiện hiển thị: Phải đồng thời thỏa mãn **tầng người dùng**, `message.extra.bme_recall` tồn tại và `injectionText` là chuỗi không trống.
- Nhấp vào mục gợi nhớ để mở rộng, hiển thị **đồ thị con hướng lực** (chỉ kết xuất các nút được gợi nhớ và các cạnh giữa chúng, sử dụng lại `GraphRenderer`).
- Các nút trong đồ thị con có thể được kéo/thu phóng, nhấp vào nút để mở **thanh bên phải** xem chi tiết nút.
- Nút thao tác (Ở dưới cùng trạng thái mở rộng):
  - **✏️ Chỉnh sửa**: Mở thanh bên để chỉnh sửa văn bản chèn vào (đếm token theo thời gian thực), sau khi lưu đánh dấu `manuallyEdited=true`.
  - **🗑 Xóa**: Xác nhận lần hai (nút chuyển sang màu đỏ, đặt lại sau 3s hết hạn), sau khi xác nhận sẽ xóa bản ghi gợi nhớ liên tục.
  - **🔄 Gợi nhớ lại**: Thực hiện lại gợi nhớ và ghi đè bản ghi, `manuallyEdited` đặt lại thành `false`.
- Không còn sử dụng hộp thoại gốc của trình duyệt `prompt()` / `alert()` / `confirm()`.
- Khi DOM trò chuyện được chèn trễ, plugin sẽ thực hiện **thử lại có giới hạn + bù đắp MutationObserver vòng đời ngắn**, tránh bỏ lỡ gắn kết trong một lần làm mới.

Lưu ý về khả năng tương thích:

- Trò chuyện cũ (không có `extra` hoặc không có `bme_recall`) sẽ tự động được xử lý là "không có bản ghi liên tục", sẽ không báo lỗi.
- Recall Card phụ thuộc vào tầng tin nhắn có thuộc tính chỉ mục ổn định (như `mesid` / `data-mesid` / `data-message-id`), sẽ không còn quay lại đoán thứ tự DOM, để tránh gắn nhầm vào tầng sai.
- Chủ đề của bên thứ ba ít nhất cần giữ lại nút tin nhắn bên ngoài `#chat .mes`; thẻ sẽ ưu tiên thử gắn vào `.mes_block`, tiếp theo là nút cha của `.mes_text`, cuối cùng quay lại nút gốc `.mes`.
- Nếu chủ đề của bên thứ ba loại bỏ hoàn toàn các điểm neo hoặc thuộc tính chỉ mục ổn định này, plugin sẽ chọn **bỏ qua gắn kết và xuất nhật ký gỡ lỗi `[ST-BME]`**, thay vì gắn kết âm thầm vào vị trí sai.

Đề xuất khắc phục sự cố (Khi dữ liệu tồn tại nhưng UI không hiển thị):

1. Mở bảng điều khiển trình duyệt, tìm kiếm nhật ký gỡ lỗi `[ST-BME] Recall Card UI` hoặc `[ST-BME] Recall Card persist`.
2. Xác nhận xem tầng mục tiêu có phải là **tin nhắn người dùng** hay không và kiểm tra xem `message.extra.bme_recall.injectionText` có trống hay không.
3. Kiểm tra xem DOM tin nhắn có còn mang thuộc tính chỉ mục tầng ổn định hay không (`mesid`, `data-mesid`, `data-message-id`, v.v.).
4. Nếu sử dụng chủ đề của bên thứ ba, hãy xác nhận rằng nút tin nhắn vẫn chứa `#chat .mes` và khu vực nội dung tin nhắn chưa loại bỏ hoàn toàn cấu trúc liên quan đến `.mes_block` / `.mes_text`.
5. Nếu trò chuyện được kết xuất không đồng bộ, hãy đợi một thời gian ngắn rồi quan sát lại; plugin sẽ tự động bù đắp và thử lại trong thời gian ngắn, thay vì chỉ thử một lần.

---

## ⚠️ Hạn chế đã biết

1. **Chất lượng ký ức phụ thuộc vào LLM** — Mô hình trích xuất không chính xác, ký ức cũng sẽ không chính xác
2. **Chế độ kết nối trực tiếp có rủi ro cross-domain** — Giới hạn CORS của trình duyệt có thể khiến yêu cầu thất bại
3. **Vector backend chỉ hỗ trợ provider đã có của SillyTavern** — Những cái không có trong danh sách cần sử dụng kết nối trực tiếp
4. **Khôi phục ưu tiên tính chính xác** — Khi thiếu nhật ký lô sẽ thoái hóa thành tái tạo toàn bộ, có thể chậm hơn

---

## 📄 License

AGPLv3 — Xem chi tiết [LICENSE](./LICENSE)