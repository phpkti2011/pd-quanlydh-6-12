# QUY CHẾ TÍNH THƯỞNG THEO BỘ PHẬN

Phần mềm Quản lý đơn hàng PD · Cập nhật 07/12/2026

> **Tài liệu này là nguồn quy chế duy nhất.** Mọi thay đổi về cách tính thưởng (code, SQL, giao diện) phải đọc tài liệu này trước và **sửa lại tài liệu này trong cùng đợt thay đổi**. Nếu tài liệu và code lệch nhau, dừng lại và hỏi Admin quy chế nào đúng, đừng tự chọn.
>
> File PDF (`QUY_CHE_TINH_THUONG.pdf`) được tạo từ file Markdown này. Sửa file `.md` rồi tạo lại PDF, không sửa tay file PDF.

---

## 0. Cách đọc tài liệu này

**Hai loại thông tin:**

| Loại | Ví dụ | Nằm ở đâu | Trong tài liệu này |
|---|---|---|---|
| **Quy tắc cố định** | Chỉ đơn Hoàn thành mới tính; chia quỹ nhóm một nửa theo doanh số, một nửa theo số đơn | Code và hàm SQL | Ghi đầy đủ, là quy chế |
| **Con số cấu hình** | Mốc doanh số, chỉ tiêu, % hoa hồng, hệ số mốc sản xuất | Cơ sở dữ liệu, chỉnh trên màn Thiết lập KPI hoặc Quản lý Nhân viên | Chỉ ghi **số minh họa**. Số thật xem trên phần mềm |

**Tên vai trò trong phần mềm:** `NhanVienKinhDoanh` (NVKD), `NhanVienSanXuat` (NVSX), `QuanLySanXuat` (QLSX), `NhanVienBinhFile`, `NhanVienThietKe`, `KeToan`, `Admin`, `Khach`.

**Mốc thời gian quan trọng:** 01/03/2026 (đổi cách tính tháng của đơn), 01/12/2026 (hoa hồng ngoài giờ và mức sàn Quản lý sản xuất có hiệu lực).

---

## 1. Tổng quan theo bộ phận

| Bộ phận (vai trò) | Các khoản thưởng | Xem ở đâu |
|---|---|---|
| **Kinh doanh** (NVKD) | (1) Hoa hồng cá nhân theo mốc, (2) Thưởng nhóm khi cả nhóm đạt chỉ tiêu, (3) Hoa hồng ngoài giờ | Báo cáo **Thưởng NVKD** |
| **Sản xuất** (NVSX) | Hoa hồng công đoạn chính + công đoạn phụ, nhân **hệ số mốc doanh số sản xuất**, rồi **trừ sai hỏng** | Báo cáo **Thưởng HHSX** |
| **Quản lý sản xuất** (QLSX) | Thưởng doanh số tổng (% trên mọi đơn hoàn thành) + hoa hồng công đoạn nếu có tham gia, nhân hệ số có **mức sàn** | Báo cáo **Thưởng HHSX** |
| **Bình file, Thiết kế** | Như nhân viên sản xuất (hoa hồng công đoạn × hệ số), **không bị trừ sai hỏng** | Báo cáo **Thưởng HHSX** |
| **Admin, Kế toán** | Không có quy chế riêng. Nếu được ghi là người tham gia một công đoạn và có % cấu hình thì tính như hoa hồng sản xuất, không bị trừ sai hỏng | Báo cáo **Thưởng HHSX** |

**Ai xem được báo cáo thưởng:** Admin xem của mọi người. Các vai trò khác chỉ xem của chính mình (lọc theo họ tên). Tài khoản không có họ tên thì bị chặn, không bao giờ trả về thưởng của người khác. Nguồn: `utils/commissionAccess.ts`.

**Điểm chung của mọi khoản thưởng:**

- Chỉ tính đơn trạng thái **Hoàn thành**. Đơn "Đã giao hàng" chưa được tính cho đến khi chuyển sang Hoàn thành. Đơn Hủy không tính.
- Doanh số luôn là số **chưa VAT** (`total_amount_pre_vat`).
- **Tháng của đơn:** đơn tạo **trước 01/03/2026** tính theo ngày tạo; đơn tạo **từ 01/03/2026** tính theo **ngày hoàn thành**. Ví dụ tạo 28/11, hoàn thành 03/12 thì tính vào tháng 12.
- **Đơn sản xuất lại** (mã có đuôi `-L1`, `-L2`…): 0 đồng, không công đoạn, không ai có hoa hồng, không đếm vào số đơn. Chi phí làm lại **trừ vào doanh số tháng của mốc sản xuất** và doanh thu công ty, **không trừ doanh số NVKD**.

---

## 2. BỘ PHẬN KINH DOANH

Tổng thưởng của một NVKD trong tháng:

```
Tổng thưởng = Hoa hồng cá nhân + Thưởng nhóm + Hoa hồng ngoài giờ
```

Hàm tính duy nhất: `calculate_sales_commission()` trong `update_sales_commission_completed_at.sql`.

### 2.1. Hoa hồng cá nhân (theo mốc)

- Doanh số cá nhân = tổng doanh số chưa VAT các đơn Hoàn thành của NVKD trong tháng (**gồm cả đơn ngoài giờ**).
- Mỗi NVKD có **bảng mốc riêng theo từng tháng** (chỉnh ở *Thiết lập KPI → Kinh doanh*). Nếu tháng đó chưa có thì dùng bảng mốc lưu trong hồ sơ nhân viên.
- Mỗi mốc gồm: từ, đến, % (ví dụ 0,5%).

**Hai quy tắc tính** (hàm `calculate_personal_commission_hybrid`):

| Quy tắc | Áp dụng cho | Công thức |
|---|---|---|
| **A** | Mốc có giới hạn trên | Hoa hồng = **toàn bộ** doanh số × % của mốc đang đạt (không chỉ phần vượt) |
| **B** | Mốc cao nhất (không giới hạn trên) | Hoa hồng = Ngưỡng × % mốc liền trước + (Doanh số − Ngưỡng) × % mốc cao nhất |

Doanh số đúng bằng ranh giới hai mốc thì tính theo mốc dưới. Doanh số bằng 0 hoặc chưa có bảng mốc thì hoa hồng = 0.

**Bảng mốc minh họa** (số thật do quản lý cài):

| Mốc | Doanh số | % |
|---|---|---|
| 1 | 0 đến 200.000.000 | 0,5% |
| 2 | Trên 200.000.000 đến 280.000.000 | 1,2% |
| 3 | Trên 280.000.000 (không giới hạn) | 2,0% |

| Doanh số | Cách tính | Hoa hồng cá nhân |
|---|---|---|
| 150.000.000 | 150.000.000 × 0,5% | 750.000 |
| 240.000.000 | 240.000.000 × 1,2% | 2.880.000 |
| 300.000.000 | 280.000.000 × 1,2% + 20.000.000 × 2% | 3.760.000 |

### 2.2. Thưởng nhóm

**Điều kiện (được cả hoặc không có gì):**

- Chỉ tiêu và % thưởng nhóm đặt ở *Thiết lập KPI → Công ty & Phòng ban*, theo tháng. Lấy dòng **Phòng Kinh Doanh**; nếu dòng đó chưa nhập chỉ tiêu thì lấy dòng **Toàn Công Ty**.
- Doanh số nhóm = tổng doanh số chưa VAT các đơn Hoàn thành có NVKD phụ trách (**gồm cả đơn ngoài giờ**).
- Doanh số nhóm **đạt hoặc vượt** chỉ tiêu thì có quỹ. Chưa đạt, hoặc chưa nhập chỉ tiêu, thì quỹ = 0 (đạt 99% vẫn bằng 0).

**Quỹ và cách chia:**

| Bước | Công thức |
|---|---|
| Quỹ | (Doanh số nhóm − Doanh số các đơn ngoài giờ đã duyệt của nhóm) × % thưởng nhóm |
| Nửa theo doanh số | (Quỹ ÷ 2) × (Doanh số cá nhân ÷ Doanh số nhóm), cả hai đã **bỏ** đơn ngoài giờ |
| Nửa theo số đơn | (Quỹ ÷ 2) × (Số đơn cá nhân ÷ Số đơn nhóm), đã **bỏ** đơn ngoài giờ và đơn sản xuất lại |
| Thưởng nhóm của 1 người | Nửa theo doanh số + Nửa theo số đơn |

Mỗi đơn đếm là 1, dù lớn hay nhỏ. Tổng thưởng nhóm của mọi NVKD bằng quỹ (lệch vài đồng do làm tròn từng người).

**Ví dụ:** chỉ tiêu 850.000.000, thưởng 1%. Doanh số nhóm 900.000.000, trong đó 40.000.000 là đơn ngoài giờ đã duyệt. NVKD A đạt 240.000.000, trong đó 20.000.000 là đơn ngoài giờ đã duyệt; không tính đơn ngoài giờ thì A có 50 đơn, cả nhóm 200 đơn.

| Diễn giải | Kết quả |
|---|---|
| 900.000.000 ≥ 850.000.000 | Đạt chỉ tiêu |
| Quỹ = (900.000.000 − 40.000.000) × 1% | 8.600.000 |
| Nửa theo doanh số = 4.300.000 × (220.000.000 ÷ 860.000.000) | 1.100.000 |
| Nửa theo số đơn = 4.300.000 × (50 ÷ 200) | 1.075.000 |
| **Thưởng nhóm của A** | **2.175.000** |

### 2.3. Hoa hồng ngoài giờ

**Đơn ngoài giờ** là đơn được **tạo** (giờ Việt Nam) vào:

- từ 19:00 đến trước 08:00 hôm sau, hoặc
- cả ngày Chủ nhật, hoặc
- cả ngày lễ có trong bảng ngày lễ (Admin khai báo).

Mốc 19:00 tính là ngoài giờ, 18:59 chưa; 07:59 là ngoài giờ, 08:00 thì chưa.

**Điều kiện được hưởng (đủ cả bốn):**

1. Đơn tạo ngoài giờ **từ ngày hiệu lực** (mặc định 01/12/2026; đơn tạo trước đó không bao giờ là ngoài giờ để không đổi số tháng đã chốt).
2. Đơn có NVKD phụ trách, không phải đơn sản xuất lại.
3. **Admin đã bấm "Duyệt ngoài giờ"** (thẻ đơn hàng hoặc Báo cáo đơn ngoài giờ). Bỏ duyệt thì hết được hưởng.
4. Đơn đã Hoàn thành; tiền tính vào tháng đơn hoàn thành.

**Cách tính:**

```
Hoa hồng ngoài giờ = Doanh số chưa VAT của đơn ngoài giờ đã duyệt × % ngoài giờ (mặc định 3%)
```

Đơn ngoài giờ **đã duyệt**: vẫn tính vào doanh số cá nhân (xét mốc), vẫn tính vào doanh số nhóm (xét đạt chỉ tiêu), nhưng **không** nằm trong quỹ thưởng nhóm và **không** đếm khi chia theo số đơn. Đơn ngoài giờ **chưa duyệt** chạy như đơn thường, không có 3%.

Ví dụ: đơn ngoài giờ 20.000.000 đã duyệt được thêm 600.000.

**Cấu hình:** % ngoài giờ chỉnh ở *Thiết lập KPI → Kinh doanh* (lưu ở `app_settings`, key `sales_overtime_commission`: `rate`, `effective_from`). Ngày lễ nhập ở cùng màn.
**Định nghĩa "ngoài giờ" chỉ nằm ở** `is_sales_overtime()`, và "đã duyệt" chỉ ở `is_overtime_order_approved()` (`setup_sales_overtime.sql`). Không chép điều kiện giờ, Chủ nhật, ngày lễ sang chỗ khác.

### 2.4. Màn đánh giá NVKD (không phải căn cứ tính thưởng)

Màn **Đánh Giá & KPI Nhân Viên Kinh Doanh** chỉ để xem hiệu suất (doanh số, số đơn, giá trị trung bình mỗi đơn, mức đạt chỉ tiêu cá nhân…). **Không dùng làm căn cứ tính thưởng.** Thưởng chỉ lấy từ `calculate_sales_commission()`.

---

## 3. BỘ PHẬN SẢN XUẤT

Công thức tổng quát cho mỗi người, mỗi tháng:

```
Thưởng = (Hoa hồng công đoạn chính + Hoa hồng công đoạn phụ + Thưởng doanh số tổng của QLSX)
         × Hệ số theo người (%) − Phần trừ sai hỏng
```

Hàm nền duy nhất: `get_staff_commission_rows()`. `calculate_staff_commission()` (bảng tổng) và `get_staff_activity_details()` (bảng chi tiết) đều gọi hàm này nên không thể lệch nhau.

### 3.1. Đơn và người được tính

- Đơn Hoàn thành, đúng tháng theo quy tắc ở mục 1, không phải đơn sản xuất lại.
- Người được tính là người có tên trong danh sách **tham gia công đoạn** của đơn (`order_process_participants`), **trừ NVKD** (NVKD không ăn hoa hồng sản xuất).
- Báo cáo **gộp theo họ tên**. Hai tài khoản trùng tên bị gộp thành một người.

### 3.2. Hoa hồng công đoạn chính ("Hoa hồng Quy trình")

Áp dụng cho công đoạn **không có phí riêng** trên đơn: Nhận file, Xử lý file, Bình file, In ấn, Thành phẩm, Ép kim (đơn không có phí ép kim), Đóng gói, Giao hàng, Đã giao hàng.

```
Hoa hồng chính = (Doanh số chưa VAT của đơn ÷ Số người cùng công đoạn đó của đơn)
                 × (% quy trình của người đó ÷ 100) × Điểm năng lực
```

- % quy trình lấy từ cấu hình **riêng từng nhân viên** (*Quản lý Nhân viên → Chỉnh sửa → Hoa hồng Quy trình*). **Không có fallback về mức chung**: chưa cấu hình thì bằng 0 (xem mục 6).
- **Điểm năng lực** là hệ số riêng từng người (ví dụ 3,5), nhân vào hoa hồng công đoạn chính.

### 3.3. Hoa hồng công đoạn phụ ("Hoa hồng Công đoạn")

Áp dụng cho Thiết kế, In khổ lớn, Bế demi, Gia công ngoài, Ép kim (theo phí ép kim), và Cán màng (xem lưu ý ở mục 6). Các công đoạn này có **phí riêng** trên đơn (phí thiết kế, phí in khổ lớn, phí ép kim, phí bế demi, phí gia công ngoài, phí cán màng).

| Tình huống | Công thức |
|---|---|
| Đơn có phí riêng cho công đoạn đó | **Phí riêng** × (% công đoạn phụ ÷ 100). Không chia số người, không nhân điểm năng lực |
| Đơn không có phí riêng, nhưng % công đoạn phụ của người đó > 0 | (Doanh số đơn ÷ Số người cùng công đoạn) × (% công đoạn phụ ÷ 100). Không nhân điểm năng lực |

Công đoạn có phí riêng thì **không** tính thêm theo % quy trình.

### 3.4. Thưởng doanh số tổng của Quản lý sản xuất

Chỉ vai trò `QuanLySanXuat` có **% Thưởng doanh số tổng** (ô trong hồ sơ nhân viên) lớn hơn 0:

```
Mỗi đơn hoàn thành trong kỳ:  Doanh số chưa VAT của đơn × (% thưởng doanh số tổng ÷ 100)
```

Tính cho **mọi đơn** hoàn thành (không cần tham gia công đoạn), không chia số người, không nhân điểm năng lực. Vẫn nhân hệ số ở mục 3.5. **Không bị trừ sai hỏng.**

### 3.5. Hệ số mốc doanh số sản xuất

**Hệ số của công ty** (áp cho cả xưởng):

1. Doanh số tháng = `production_revenue_in_period()`: tổng doanh số chưa VAT các đơn Hoàn thành trong tháng, **đã trừ chi phí các đơn sản xuất lại** (tính vào tháng đơn làm lại hoàn thành). Đây là nơi **duy nhất** tính doanh số này.
2. Hệ số = % của **mốc cao nhất mà doanh số đã vượt qua** (`get_production_tier_rate()`). Không xét cận trên của mốc (tránh rơi vào khoảng trống giữa hai mốc thì ra 0%).
3. Mốc đặt **theo từng tháng** ở *Thiết lập KPI → Sản xuất*. Tháng chưa cấu hình riêng thì dùng **mốc chung**. Doanh số chưa tới mốc thấp nhất thì hệ số = 0.
4. Tháng xét hệ số là tháng của ngày bắt đầu kỳ ("Từ ngày").

**Mốc minh họa** (ví dụ từ file `fix_production_global_tiers.sql`; mốc thật xem trên phần mềm):

| Doanh số tháng (chưa VAT) | Hệ số công ty |
|---|---|
| Từ 0 | 40% |
| Từ 620.000.000 | 70% |
| Từ 660.000.000 | 100% |
| Từ 700.000.000 | 150% |

**Hệ số theo người** (hàm duy nhất `staff_production_tier_pct()` trong `setup_production_tier_override.sql`):

| Đối tượng | Hệ số áp dụng |
|---|---|
| **Quản lý sản xuất** | `max(mức sàn, hệ số công ty)`. Mức sàn mặc định **100%**, có hiệu lực **từ tháng 12/2026**; trước đó theo hệ số công ty |
| **Nhân viên được Admin chọn riêng** (cho tháng đó) | Đúng mốc Admin đã chọn, **thay thế** hệ số công ty |
| **Mọi người còn lại** | Hệ số công ty (theo KPI) |

Với mốc minh họa trên, Quản lý sản xuất nhận: công ty 40% → **100%**; 70% → **100%**; 100% → 100%; 150% → **150%**.

**Quy tắc chọn mốc riêng cho nhân viên:**

- Chỉ **Admin** chọn, bằng biểu tượng bút ở cột "Hệ số" trong báo cáo **Thưởng HHSX**.
- Chỉ chọn trong **các mốc của chính tháng đó** (cao hơn hay thấp hơn mốc công ty đạt đều được). CSDL từ chối số không nằm trong bảng mốc.
- Chỉ áp dụng cho **tháng đang xem** (tháng của "Từ ngày"). Không tự chuyển sang tháng sau.
- Không chọn thì theo KPI. Chọn lại "Theo KPI" là xoá lựa chọn.
- Không chỉnh được cho Quản lý sản xuất (đã có mức sàn).
- Nếu sau đó sửa bảng mốc của tháng, mốc đã chọn giữ nguyên số cũ cho đến khi chọn lại.
- Dòng đã chỉnh hiện nhãn "Admin chỉnh"; Quản lý sản xuất hiện nhãn "Cố định QLSX".
- Lưu ở bảng `production_tier_overrides`, chỉ Admin ghi được.

**Cấu hình mức sàn:** *Thiết lập KPI → Sản xuất* (app_settings key `production_manager_tier`: `min_pct`, `effective_from`). Muốn áp mức sàn cho tháng cũ thì lùi "Áp dụng từ tháng"; việc này đổi số khi xem lại các tháng từ tháng đó.

### 3.6. Trừ sai hỏng

Khoản tiền do sản xuất làm hư hỏng, **Admin nhập theo tháng** (ở tab **Trừ sai hỏng** trong báo cáo Thưởng HHSX, chỉ Admin thấy).

- **Chỉ trừ vị trí `NhanVienSanXuat`.** Thiết kế, Bình file, Quản lý sản xuất, Admin, Kế toán, Kinh doanh không bị trừ và **không được đếm** vào số người chia. Cờ `is_deductible` trong `get_staff_commission_rows` quyết định; giao diện chỉ đọc số đã tính, không chia lại.
- Phần trừ mỗi người = `FLOOR(Tổng khoản trừ của tháng ÷ Số NVSX có thưởng > 0)` (trùng tên chỉ đếm một người).
- Phần trừ **tính sau hệ số**, ăn dần vào hoa hồng từng đơn từ đơn **mới nhất lùi về trước**.
- Trừ không vượt quá thưởng của người đó (chặn ở 0). Phần dư **không chia lại** cho người khác.
- Đơn bị ăn hết thì biến khỏi bảng chi tiết.
- Nhân viên chỉ thấy số thưởng đã trừ; chỉ Admin thấy khoản trừ.

### 3.7. Ví dụ tính

**Ví dụ 1: nhân viên sản xuất.** Đơn 10.000.000 chưa VAT, 2 người làm công đoạn In. % In của A = 5%, điểm năng lực của A = 1,2.

| Bước | Kết quả |
|---|---|
| Hoa hồng chính = (10.000.000 ÷ 2) × 5% × 1,2 | 300.000 |
| Hệ số công ty tháng này 70% | 300.000 × 70% = 210.000 |
| Phần trừ sai hỏng của A (giả sử 50.000) | 210.000 − 50.000 = **160.000** |

**Ví dụ 2: nhân viên thiết kế.** Đơn có phí thiết kế 1.000.000, % Thiết Kế của B = 30%: hoa hồng phụ = 1.000.000 × 30% = 300.000, rồi nhân hệ số của B. Không nhân điểm năng lực, không bị trừ sai hỏng.

**Ví dụ 3: Quản lý sản xuất** có % thưởng doanh số tổng 0,5%. Đơn 20.000.000 cho 100.000. Công ty đang đạt hệ số 70% thì từ 12/2026 Quản lý nhận 100.000 × **100%** = 100.000 (không bị kéo xuống 70%).

**Ví dụ 4: Admin chọn riêng.** Công ty đạt 40%. Admin chọn mốc 100% cho nhân viên C trong tháng này. Hoa hồng gốc của C là 1.000.000 thì C nhận 1.000.000 × 100% = 1.000.000 (người khác chưa được chỉnh vẫn nhận 400.000 trên cùng mức gốc).

---

## 4. Bản đồ nguồn (sửa quy chế thì sửa đúng chỗ này)

| Quy tắc | Hàm hoặc nơi duy nhất | File SQL gốc |
|---|---|---|
| Hoa hồng cá nhân + thưởng nhóm + ngoài giờ NVKD | `calculate_sales_commission()` | `update_sales_commission_completed_at.sql` |
| Cách tính hoa hồng cá nhân theo mốc | `calculate_personal_commission_hybrid()` | `update_sales_commission_final.sql` |
| Đơn ngoài giờ / đã duyệt / duyệt | `is_sales_overtime()`, `is_overtime_order_approved()`, `set_order_overtime_approval()` | `setup_sales_overtime.sql` |
| Hoa hồng sản xuất từng dòng | `get_staff_commission_rows()` | `setup_rework_orders.sql`, `setup_production_defect_deduction.sql`, `fix_stage_rate_no_fallback.sql` (**ba file giống hệt nhau, sửa cả ba**) |
| Doanh số tháng cho mốc sản xuất | `production_revenue_in_period()` | `setup_rework_orders.sql` |
| Hệ số công ty theo mốc | `get_production_tier_rate()` | `update_production_tiers_per_month.sql`, `fix_production_tier_gap.sql` |
| Hệ số theo người (mức sàn QLSX, Admin chọn riêng) | `staff_production_tier_pct()`, `set_production_tier_override()` | `setup_production_tier_override.sql` |
| Số liệu thông báo mốc | `get_production_commission_summary()` | `setup_rework_orders.sql` |
| Trừ sai hỏng | bảng `production_defect_deductions` + cờ `is_deductible` | `setup_production_defect_deduction.sql` |
| Phân quyền xem thưởng | `resolveCommissionScope()` | `utils/commissionAccess.ts` |

**Màn hình cấu hình:**

| Cần chỉnh | Vào đâu |
|---|---|
| Bảng mốc hoa hồng cá nhân NVKD (theo tháng) | Thiết lập KPI → Kinh doanh |
| % hoa hồng ngoài giờ, ngày lễ | Thiết lập KPI → Kinh doanh |
| Chỉ tiêu và % thưởng nhóm (Phòng Kinh Doanh, Toàn Công Ty) | Thiết lập KPI → Công ty & Phòng ban |
| Mốc thưởng sản xuất (theo tháng, mốc chung) | Thiết lập KPI → Sản xuất |
| Mức sàn Quản lý sản xuất | Thiết lập KPI → Sản xuất (phía dưới bảng mốc) |
| % quy trình, % công đoạn phụ, điểm năng lực, % thưởng doanh số tổng của QLSX | Quản lý Nhân viên → Chỉnh sửa (và bảng "Bảng % hoa hồng") |
| Hệ số riêng một nhân viên trong một tháng | Báo cáo Thưởng HHSX → biểu tượng bút ở cột Hệ số (Admin) |
| Khoản trừ sai hỏng | Báo cáo Thưởng HHSX → tab Trừ sai hỏng (Admin) |
| Duyệt đơn ngoài giờ | Thẻ đơn hàng, hoặc Báo cáo đơn ngoài giờ (Admin) |

---

## 5. Quy tắc khi sửa code hoặc SQL liên quan đến thưởng

Mỗi quy tắc dưới đây đã từng gây lỗi thật. Chi tiết kỹ thuật xem thêm `CLAUDE.md`.

1. **Mỗi quy tắc chỉ tính ở một hàm** (bảng mục 4). Không chép lại công thức sang TypeScript hay sang hàm khác. Giao diện chỉ đọc kết quả.
2. **Sửa một hàm thì sửa cả file gốc đang định nghĩa nó**, không chỉ tạo thêm file `fix_*.sql` mới (file mới chạy sau sẽ đè hàm đúng). `get_staff_commission_rows` có ở ba file, phải sửa cả ba.
3. **Không bao giờ chạy lại** các file cũ: `db_schema.sql`, `db_commission.sql` (xoá sạch dữ liệu), `setup_production_commission_tiers.sql` (xoá mốc thưởng mọi tháng), `fix_stage_rate_lookup.sql`, `disable_notification_triggers.sql`, `fix_commission_transition.sql`, `fix_kpi_staff_commission.sql` (hàm thưởng NVKD bản cũ, có VAT), `fix_debt_report.sql`, và các `get_dashboard_stats*` cũ.
4. **Bảng mới phải có GRANT** theo `_TEMPLATE_tao_bang_moi.sql` (CREATE → GRANT cho `authenticated` và `service_role`, không cấp `anon` → RLS → `NOTIFY pgrst`).
5. **Thứ tự triển khai:** chạy SQL trong Supabase SQL Editor trước, deploy giao diện sau. Mỗi lần sửa SQL phải nói rõ **file nào chạy, theo thứ tự nào**. Deploy chạy từ GitHub (`origin/master` → Vercel); chưa commit và push thì bản deploy không có thay đổi.
6. **Không kéo từng dòng đơn về TypeScript để cộng** (Supabase cắt ở 1.000 dòng mỗi truy vấn, số liệu thiếu mà không báo lỗi).
7. **Đơn sản xuất lại** phải bị loại khỏi mọi báo cáo "số đơn" (`rework_of_order_id IS NULL`), đứng cạnh chỗ loại đơn Hủy.
8. **Không đưa fallback về "mức chung"** vào hoa hồng công đoạn: key không có trong cấu hình nhân viên thì bằng 0.
9. **Sửa quy chế thì cập nhật tài liệu này** (cả `.md` lẫn PDF) trong cùng đợt, và ghi vào mục 7.

---

## 6. Điểm cần biết và giới hạn hiện tại

- **Khâu "chưa cấu hình" bằng 0:** từ khi sửa lỗi (29/08/2026), công đoạn nào chưa có % trong hồ sơ nhân viên thì hoa hồng bằng 0, không còn ăn mức chung. Ba khâu Ép kim, Đã giao hàng, Bế demi trước đây không có ô cấu hình; file `backfill_commission_stages_zero.sql` là bản vá dữ liệu một lần để giữ nguyên mức đang chạy cho ba khâu này. Cần kiểm tra trên CSDL thật xem đã chạy chưa trước khi quyết định chạy.
- **Tab "Cấu hình" trong báo cáo Thưởng HHSX** (sửa mức hoa hồng chung theo công đoạn, bảng `commission_policies` loại `MAINTASK_RATE` / `SUBTASK_RATE`) **không còn ảnh hưởng số thưởng**: hàm tính chỉ đọc % riêng từng nhân viên. Sửa ở tab đó không đổi tiền ai. Muốn đổi mức hoa hồng phải sửa trong *Quản lý Nhân viên → Chỉnh sửa*.
- **Cán màng chưa có ô cấu hình:** công thức có xử lý công đoạn Cán màng (phí cán màng), nhưng form nhân viên hiện chỉ có 5 ô công đoạn phụ (Thiết kế, In khổ lớn, Bế demi, Gia công ngoài, Ép kim). Chưa có ô % cho Cán màng nên hoa hồng Cán màng thực tế bằng 0. Muốn tính phải thêm ô vào `utils/commissionFields.ts` và hỏi Admin mức %.
- **Chuông thông báo và tin nhắn buổi sáng** (`NotificationBell`, `notify_production_revenue`) vẫn hiện **hệ số chung của công ty**, không phải hệ số riêng từng người. Một Quản lý sản xuất hoặc nhân viên được Admin chỉnh có thể thấy "×70%" ở chuông nhưng "×100%" trong báo cáo. Báo cáo Thưởng HHSX mới là số chính thức.
- **Gộp theo họ tên:** hai nhân viên trùng tên bị gộp trong báo cáo thưởng sản xuất, và nút chỉnh hệ số riêng bị khoá với tên trùng. Cần đặt tên khác nhau.
- **Doanh số mốc sản xuất trừ chi phí làm lại, doanh số NVKD thì không.** Hai con số này cố ý khác nhau.
- **Mức sàn Quản lý sản xuất chỉ từ 12/2026.** Tháng 11/2026 trở về trước Quản lý vẫn theo hệ số công ty, trừ khi Admin lùi ngày áp dụng.
- **Con số mẫu trong tài liệu** (mốc, chỉ tiêu, % hoa hồng) chỉ để minh họa. Số thật lấy từ phần mềm.

---

## 7. Lịch sử thay đổi quy chế

| Ngày | Thay đổi |
|---|---|
| 01/03/2026 | Doanh số NVKD và doanh số mốc sản xuất tính theo ngày **hoàn thành** (đơn cũ giữ theo ngày tạo) |
| 01/08/2026 | Thêm **trừ sai hỏng** cho thưởng sản xuất (nhập theo tháng, chia đều NVSX có thưởng) |
| 29/08/2026 | Hoa hồng công đoạn: bỏ fallback về mức chung, chưa cấu hình = 0 |
| 23/09/2026 | Hệ số công ty lấy mốc cao nhất đã vượt, không xét cận trên (hết lỗi 0% ở khoảng trống giữa hai mốc) |
| 01/10/2026 | **Đơn sản xuất lại**: 0 đồng, không hoa hồng, trừ chi phí vào doanh số mốc sản xuất |
| 31/10/2026 | Trừ sai hỏng chỉ áp cho vị trí NVSX |
| Hiện hành | Thưởng nhóm NVKD: cổng là chỉ tiêu ở Thiết lập KPI, quỹ chia đôi theo doanh số và số đơn (thay bảng `GROUP_TIER` cũ) |
| 22–25/11/2026 | Viết xong **hoa hồng ngoài giờ NVKD** (+3%, cần Admin duyệt); có hiệu lực cho đơn tạo từ **01/12/2026** |
| 12/2026 | **Mức sàn 100%** cho Quản lý sản xuất (từ tháng 12/2026) và Admin chọn **hệ số riêng từng nhân viên** theo tháng, trong các mốc của tháng đó |
| 12/2026 | Màn đánh giá NVKD thêm giá trị trung bình mỗi đơn, bỏ nhãn "Top Performer" (không ảnh hưởng thưởng) |

| 12/2026 | Thêm 3 tài liệu riêng cho nhân viên (Kinh doanh, Sản xuất, Quản lý sản xuất) ở `docs/nhan-vien/` |

*Khi thay đổi quy chế, thêm một dòng vào bảng này.*

---

## 8. Tài liệu phát cho nhân viên

Ba tài liệu viết bằng ngôn ngữ đời thường, **phát cho nhân viên** (không có tên hàm hay tên file SQL). Mốc, chỉ tiêu, % trong đó chỉ là **số ví dụ**, kèm bảng "của tôi" để quản lý điền tay.

| File (cả `.md` và `.pdf`) | Người đọc |
|---|---|
| `docs/nhan-vien/QUY_CHE_THUONG_KINH_DOANH` | Nhân viên kinh doanh |
| `docs/nhan-vien/QUY_CHE_THUONG_SAN_XUAT` | Nhân viên sản xuất, thiết kế, bình file |
| `docs/nhan-vien/QUY_CHE_THUONG_QUAN_LY_SAN_XUAT` | Quản lý sản xuất |

**Quy tắc giữ cho các file này không lệch với bản tổng:**

- Đổi quy chế ở bản tổng thì **sửa luôn file nhân viên của bộ phận liên quan** trong cùng đợt, rồi chạy `node scripts/build_quy_che_pdf.mjs` để tạo lại **cả 4 PDF**.
- Tài liệu sản xuất cho nhân viên **cố ý không nhắc khoản trừ sai hỏng** (quyết định của Admin). Đừng thêm mục đó vào nếu chưa được Admin đồng ý.
- Tài liệu nhân viên cũng cố ý **không nhắc Cán màng** (chưa có ô cấu hình, xem mục 6).
- Nhân viên giao hàng (`NhanVienGiaoHang`, có trong menu Thưởng HHSX ở `App.tsx` nhưng không có trong danh sách vai trò của `types.ts`) tính theo cách của nhóm sản xuất; chưa có tài liệu riêng.
- Các file `docs/Chinh_sach_thuong_NVKD_2026-12.*` và `docs/Huong_dan_tinh_thuong_NVKD*` là tài liệu Word/PDF có từ trước, không được tạo từ các file Markdown này nên sẽ không tự cập nhật; bản mới ở `docs/nhan-vien/` thay thế được chúng.
