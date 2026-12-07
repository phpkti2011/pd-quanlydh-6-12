# Hướng dẫn cho AI làm việc trong repo này

Đọc hết trước khi sửa bất cứ thứ gì. Mỗi quy tắc dưới đây đều đúc từ một lỗi đã xảy ra thật.

## BẮT BUỘC: đọc quy chế thưởng trước khi đụng vào bất cứ thứ gì liên quan đến thưởng

Mọi việc liên quan đến **hoa hồng, thưởng, hệ số, mốc, chỉ tiêu, trừ sai hỏng, ngoài giờ** (SQL, hàm RPC, báo cáo Thưởng NVKD / Thưởng HHSX, Thiết lập KPI, thông báo mốc thưởng) phải **đọc `docs/QUY_CHE_TINH_THUONG.md` trước**. Đó là quy chế theo từng bộ phận (Kinh doanh, Sản xuất, Quản lý sản xuất, Thiết kế/Bình file, Admin/Kế toán), kèm công thức, ví dụ, bản đồ hàm nguồn và các giới hạn đã biết.

- **Tài liệu là nguồn sự thật về quy chế.** Code lệch tài liệu thì dừng lại và hỏi người dùng quy chế nào đúng, đừng tự chọn.
- **Đổi quy chế thì cập nhật tài liệu trong cùng đợt**: sửa `docs/QUY_CHE_TINH_THUONG.md`, thêm một dòng vào mục "Lịch sử thay đổi quy chế", rồi tạo lại PDF bằng `npm i --no-save marked` (lần đầu) và `node scripts/build_quy_che_pdf.mjs`. Không sửa tay file PDF. Commit cả `.md` lẫn `.pdf`.
- **Còn 3 tài liệu phát cho nhân viên** ở `docs/nhan-vien/` (Kinh doanh, Sản xuất, Quản lý sản xuất). Đổi quy chế của bộ phận nào thì **sửa luôn file nhân viên của bộ phận đó** và tạo lại PDF (cùng một lệnh ở trên tạo cả 4 file). Tài liệu nhân viên sản xuất cố ý không nhắc khoản trừ sai hỏng, đừng tự thêm vào.
- Con số cấu hình (mốc, chỉ tiêu, %) nằm trong CSDL, tài liệu chỉ ghi số minh họa. Đừng ghi số thật vào tài liệu như thể là quy tắc cố định.

## CSDL: Supabase, SQL chạy tay

- **Không dùng migrations.** Mọi file `*.sql` ở thư mục gốc được **chạy tay** trong Supabase Dashboard → SQL Editor. Code không tự chạy chúng.
- Mỗi lần sửa SQL phải nói rõ với người dùng **file nào cần chạy, theo thứ tự nào**, và phần frontend phụ thuộc vào nó **chỉ được deploy sau khi SQL đã chạy**.

## BẮT BUỘC: bảng mới phải có GRANT (Supabase từ 30/10/2026)

Từ 30/10/2026 Supabase **không tự cấp quyền Data API** cho bảng mới trong schema `public`. Tạo bảng thiếu GRANT → phần mềm báo `permission denied` ngay khi gọi `supabase.from('ten_bang')`.

- **Mọi `CREATE TABLE` phải theo mẫu `_TEMPLATE_tao_bang_moi.sql`**: CREATE → GRANT → RLS + policy → `NOTIFY pgrst`.
- Cấp `SELECT, INSERT, UPDATE, DELETE` cho **`authenticated`** và **`service_role`**.
- **Không cấp `anon`.** Dự án không có chỗ nào chưa đăng nhập đọc thẳng bảng (trang tra cứu công khai đi qua RPC).
- Ngoại lệ duy nhất: bảng **chỉ trigger / hàm `SECURITY DEFINER`** đọc ghi (vd `production_tier_notify_state`) thì không GRANT — nhưng **phải** ghi comment `-- CỐ Ý KHÔNG GRANT: <lý do>` ngay dưới `CREATE TABLE`.
- 18/19 file SQL cũ có `CREATE TABLE` **không có GRANT** vì tạo trước ngày đó. **Đừng sao chép chúng làm mẫu.** Bảng của chúng đã có quyền, không cần sửa lại.
- Hook trong `.claude/settings.json` tự chạy `scripts/check_sql_grants.mjs` sau mỗi lần ghi file `.sql` và **chặn** nếu thiếu GRANT. Thấy cảnh báo thì sửa, không bỏ qua.

## Bẫy tái phát: file SQL mới đè lên hàm đúng

Repo có nhiều file `fix_*.sql` cùng định nghĩa một hàm. Ai chạy file mới hơn là hàm bị ghi đè. Đã xảy ra 3 lần (`admin_delete_user`, `get_staff_commission_rows`, `get_production_tier_rate`).

- Khi sửa một hàm: **sửa cả file gốc đang định nghĩa nó**, không chỉ tạo file `fix_` mới.
- **Không giữ 2 bản logic song song** (SQL và TypeScript) cho cùng một việc.
- Doanh số tháng cho mốc thưởng sản xuất chỉ tính ở **một** hàm `production_revenue_in_period()` (`setup_rework_orders.sql`), đã trừ chi phí đơn sản xuất lại. `get_production_commission_summary` và `get_staff_commission_rows` gọi hàm đó — **đừng chép lại đoạn `SUM(total_amount_pre_vat)`** vào hàm nào nữa.
- **Thưởng nhóm NVKD chỉ tính ở một hàm** `calculate_sales_commission()` (`update_sales_commission_completed_at.sql`). Cổng là chỉ tiêu doanh số CHƯA VAT ở Thiết lập KPI (`sales_targets`, dòng Sales, không có thì Company). Đạt thì quỹ = doanh số nhóm × %, chia đôi: nửa theo tỉ lệ doanh số, nửa theo tỉ lệ số đơn (không tính đơn sản xuất lại). Bảng `GROUP_TIER` không còn dùng. `fix_commission_transition.sql` và `fix_kpi_staff_commission.sql` có bản cũ của hàm này, **đừng chạy lại**.
- **Khoản trừ sai hỏng chỉ trừ vị trí `NhanVienSanXuat`.** Thiết kế, bình file, quản lý sản xuất, admin, kế toán, kinh doanh không bị trừ và không được đếm vào số người chia. Quy tắc nằm ở `get_staff_commission_rows` (cờ `is_deductible`); `DefectDeductionTab.tsx` chỉ đọc `deduction_amount`, đừng chia lại ở TypeScript. Hàm này có trong `setup_rework_orders.sql`, `setup_production_defect_deduction.sql`, `fix_stage_rate_no_fallback.sql`: sửa cả ba.
- **Danh sách công nợ chỉ lấy từ `get_debt_orders()` ở `fix_debt_remaining_calc.sql`**, phải loại đơn `Huy`. `fix_debt_report.sql` là bản cũ (`update_finance_reports.sql` đã làm rỗng), đừng chạy lại (bản `fix_debt_report.sql` từng làm mất điều kiện loại đơn Hủy).
- **Số liệu màn Tổng quan chỉ tính ở một hàm** `get_dashboard_overview()` (`setup_dashboard_overview.sql`); `dashboardService.ts` chỉ gọi RPC. **Đừng kéo từng dòng đơn về TypeScript để cộng**: Supabase cắt ở 1.000 dòng/truy vấn, xem nhiều tháng sẽ thiếu số mà không báo lỗi. Hàm cố ý để SECURITY INVOKER (RLS giữ nguyên). `get_dashboard_stats*` ở các file `db_dashboard*.sql` / `fix_*` là bản cũ, đừng chạy lại.

## Đơn sản xuất lại (`rework_of_order_id IS NOT NULL`)

- Là đơn làm lại do xưởng làm hỏng: 0đ, không công đoạn, không hoa hồng; mã `<mã gốc>-L1, -L2…` do trigger `set_order_code` sinh. Xem `setup_rework_orders.sql`.
- Mọi báo cáo "số đơn" phải **loại** chúng (`rework_of_order_id IS NULL`), đứng cạnh chỗ đang loại đơn `Huy`. Doanh thu công ty và doanh số mốc sản xuất **trừ** `rework_cost`; doanh số **NVKD không trừ**.
- Liên kết gốc ↔ làm lại gắn ở `orderService.attachReworkLinks` bằng truy vấn phụ, **không** dùng embed tự tham chiếu `orders!rework_of_order_id` (PostgREST hay báo PGRST201).

## File SQL KHÔNG được chạy lại

- `db_schema.sql`, `db_commission.sql` — có `DROP TABLE ... CASCADE`, **xoá sạch dữ liệu**.
- `setup_production_commission_tiers.sql` — dòng 12 xoá mốc thưởng sản xuất của **mọi tháng**.
- `fix_stage_rate_lookup.sql`, `disable_notification_triggers.sql` — bản cũ, chạy sẽ làm mất tính năng mới hơn.

## Sau khi sửa xong

- Deploy chạy từ GitHub (`origin/master` → Vercel). **Chưa commit + push thì bản deploy không có gì.** Mỗi khi để việc treo chưa commit, phải nói rõ điều này với người dùng.
- Push ngay sau khi commit.
