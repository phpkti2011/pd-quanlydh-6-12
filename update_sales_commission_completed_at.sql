-- ==============================================================================
-- calculate_sales_commission — NGUỒN DUY NHẤT của hoa hồng + thưởng nhóm NVKD
--
-- 1. Doanh số NVKD tính theo completed_at (từ tháng 3/2026)
--      - Đơn tạo trước 01/03/2026: tính theo created_at (giữ nguyên)
--      - Đơn tạo từ 01/03/2026: tính theo completed_at
--    Doanh số luôn là CHƯA VAT (total_amount_pre_vat).
--
-- 2. THƯỞNG NHÓM (chạy lại file này là đủ, không còn dùng bảng GROUP_TIER):
--      - Chỉ tiêu + % thưởng lấy từ màn "Thiết lập KPI" (bảng sales_targets):
--        dòng Phòng Kinh Doanh ('Sales'); không có thì dòng Toàn Công Ty ('Company').
--      - Doanh số nhóm (chưa VAT) >= chỉ tiêu  ->  có quỹ.
--        Chưa đạt, hoặc chưa nhập chỉ tiêu     ->  quỹ = 0.
--      - Quỹ = (doanh số nhóm − doanh số NGOÀI GIỜ của nhóm) x % / 100.
--        Doanh số ngoài giờ vẫn được cộng vào doanh số nhóm để XÉT ĐẠT chỉ tiêu,
--        nhưng không nằm trong quỹ (đơn ngoài giờ đã hưởng hoa hồng ngoài giờ riêng).
--      - Quỹ CHIA ĐÔI (cả hai phần đều đã bỏ đơn ngoài giờ):
--          khoảng 1 = quỹ/2 x (doanh số cá nhân / doanh số nhóm)
--          khoảng 2 = quỹ/2 x (số đơn cá nhân  / số đơn nhóm)
--        Thưởng nhóm của 1 NVKD = khoảng 1 + khoảng 2.
--      - Doanh số nhóm và số đơn nhóm chỉ tính các đơn có NVKD phụ trách, đúng bằng
--        tập đơn đem chia, nên tổng thưởng nhóm của mọi NVKD = quỹ (lệch tối đa
--        vài đồng do làm tròn từng người).
--      - Số đơn KHÔNG tính đơn sản xuất lại (rework_of_order_id IS NOT NULL).
--
-- 3. HOA HỒNG NGOÀI GIỜ (setup_sales_overtime.sql phải chạy TRƯỚC file này):
--      - Đơn ngoài giờ = đơn tạo ngoài giờ VÀ ĐƯỢC ADMIN DUYỆT:
--        is_overtime_order_approved(o.id, o.created_at) = is_sales_overtime(created_at)
--        (19:00 -> 08:00 giờ VN, Chủ nhật, hoặc ngày trong bảng holidays; chỉ từ ngày
--        effective_from trở đi) + có dòng ở order_overtime_approvals.
--        Đơn tạo ngoài giờ nhưng CHƯA duyệt: chạy như đơn THƯỜNG (vào mốc, vào quỹ
--        nhóm và số đơn chia quỹ, không được cộng 3%).
--        ĐỪNG chép điều kiện này sang chỗ khác — chỉ gọi is_overtime_order_approved().
--      - NVKD hưởng thêm [rate]% (app_settings 'sales_overtime_commission', mặc định 3)
--        trên doanh số chưa VAT của các đơn ngoài giờ  ->  cột overtime_comm.
--      - Thưởng cá nhân theo mốc KHÔNG đổi: đơn ngoài giờ vẫn nằm trong personal_sales
--        và tính theo mốc như đơn thường (đã gồm cả đơn ngoài giờ).
--      - total_comm = personal_comm + group_comm + overtime_comm.
--      - Đơn sản xuất lại không bao giờ là ngoài giờ (0đ).
--
--    Hệ quả cho các cột cũ: completed_order_count / group_order_count giờ là số đơn
--    CHIA QUỸ (không gồm đơn ngoài giờ). Số đơn ngoài giờ nằm ở overtime_order_count.
--
-- Lưu ý khi sửa: file fix_commission_transition.sql và fix_kpi_staff_commission.sql
-- cũng từng định nghĩa hàm này (bản cũ, có VAT). ĐỪNG chạy lại chúng.
--
-- Chạy trong Supabase SQL Editor, SAU setup_sales_overtime.sql. Chạy XONG rồi mới
-- deploy phần giao diện (SalesCommissionModal) đọc các cột mới.
-- ==============================================================================

DROP FUNCTION IF EXISTS calculate_sales_commission(DATE, DATE);
DROP FUNCTION IF EXISTS calculate_sales_commission(DATE, DATE, TEXT);

CREATE OR REPLACE FUNCTION calculate_sales_commission(
    p_start_date DATE,
    p_end_date DATE,
    p_sales_rep_name TEXT DEFAULT NULL
)
RETURNS TABLE (
    sales_rep_name TEXT,
    personal_sales NUMERIC,        -- doanh số cá nhân (GỒM đơn ngoài giờ, dùng xác định mốc)
    personal_comm NUMERIC,
    group_sales_total NUMERIC,     -- doanh số nhóm (GỒM đơn ngoài giờ, dùng xét cổng chỉ tiêu)
    group_comm NUMERIC,
    total_comm NUMERIC,            -- = personal_comm + group_comm + overtime_comm
    commission_tiers JSONB,
    -- Các cột thêm sau (giao diện Thưởng NVKD đọc):
    group_target NUMERIC,          -- chỉ tiêu doanh số nhóm (chưa VAT), 0 = chưa nhập
    group_rate NUMERIC,            -- % thưởng (vd 1 = 1%)
    group_bonus_fund NUMERIC,      -- quỹ thưởng nhóm (0 nếu chưa đạt chỉ tiêu)
    completed_order_count BIGINT,  -- số đơn chia quỹ của NVKD này (không tính đơn SX lại, không tính đơn ngoài giờ)
    group_order_count BIGINT,      -- tổng số đơn chia quỹ của nhóm
    group_comm_sales NUMERIC,      -- khoảng 1: phần chia theo doanh số
    group_comm_orders NUMERIC,     -- khoảng 2: phần chia theo số đơn
    -- Hoa hồng ngoài giờ:
    overtime_sales NUMERIC,        -- doanh số chưa VAT các đơn ngoài giờ ĐÃ DUYỆT của NVKD này
    overtime_order_count BIGINT,   -- số đơn ngoài giờ ĐÃ DUYỆT của NVKD này
    overtime_rate NUMERIC,         -- % hoa hồng ngoài giờ (vd 3 = 3%)
    overtime_comm NUMERIC,         -- = overtime_sales x overtime_rate / 100
    group_overtime_sales NUMERIC   -- doanh số ngoài giờ của cả nhóm (đã trừ khỏi quỹ)
) AS $$
DECLARE
    v_group_sales NUMERIC := 0;
    v_group_ot_sales NUMERIC := 0;
    v_group_orders BIGINT := 0;
    v_group_target NUMERIC := 0;
    v_group_rate NUMERIC := 0;
    v_group_fund NUMERIC := 0;
    v_ot_rate NUMERIC;
    v_month INT := EXTRACT(MONTH FROM p_start_date)::INT;
    v_year INT := EXTRACT(YEAR FROM p_start_date)::INT;
    v_transition_date DATE := '2026-03-01';
BEGIN
    -- 0. % hoa hồng ngoài giờ (mặc định 3 nếu chưa có cấu hình).
    SELECT (s.value->>'rate')::NUMERIC INTO v_ot_rate
    FROM app_settings s
    WHERE s.key = 'sales_overtime_commission';
    v_ot_rate := COALESCE(v_ot_rate, 3);

    -- A. Doanh số + số đơn của CẢ NHÓM (các đơn có NVKD phụ trách).
    --    Không phụ thuộc p_sales_rep_name: NVKD xem riêng vẫn thấy đúng phần của mình.
    --    Đơn ngoài giờ = đơn gốc (không phải SX lại) tạo ngoài giờ VÀ đã được Admin duyệt.
    SELECT COALESCE(SUM(o.total_amount_pre_vat), 0),
           COALESCE(SUM(o.total_amount_pre_vat)
                    FILTER (WHERE o.rework_of_order_id IS NULL AND is_overtime_order_approved(o.id, o.created_at)), 0),
           COUNT(o.id) FILTER (WHERE o.rework_of_order_id IS NULL AND NOT is_overtime_order_approved(o.id, o.created_at))
    INTO v_group_sales, v_group_ot_sales, v_group_orders
    FROM orders o
    JOIN profiles p ON o.sales_rep_id = p.id
    WHERE o.status = 'HoanThanh'
    AND (
        -- Đơn cũ (tạo trước 01/03/2026): tính theo created_at
        (o.created_at::DATE < v_transition_date
         AND o.created_at::DATE >= p_start_date
         AND o.created_at::DATE <= p_end_date)
        OR
        -- Đơn mới (tạo từ 01/03/2026): tính theo completed_at
        (o.created_at::DATE >= v_transition_date
         AND o.completed_at IS NOT NULL
         AND o.completed_at::DATE >= p_start_date
         AND o.completed_at::DATE <= p_end_date)
    );

    -- B. Chỉ tiêu + % thưởng nhóm từ màn Thiết lập KPI.
    --    Ưu tiên Phòng Kinh Doanh, không có (hoặc chỉ tiêu = 0) thì Toàn Công Ty.
    SELECT st.target_amount, st.commission_rate
    INTO v_group_target, v_group_rate
    FROM sales_targets st
    WHERE st.department_name = 'Sales'
    AND st.period_month = v_month
    AND st.period_year = v_year
    AND COALESCE(st.target_amount, 0) > 0
    ORDER BY st.created_at DESC NULLS LAST, st.id DESC
    LIMIT 1;

    IF v_group_target IS NULL THEN
        SELECT st.target_amount, st.commission_rate
        INTO v_group_target, v_group_rate
        FROM sales_targets st
        WHERE st.department_name = 'Company'
        AND st.period_month = v_month
        AND st.period_year = v_year
        AND COALESCE(st.target_amount, 0) > 0
        ORDER BY st.created_at DESC NULLS LAST, st.id DESC
        LIMIT 1;
    END IF;

    v_group_target := COALESCE(v_group_target, 0);
    v_group_rate := COALESCE(v_group_rate, 0);

    -- C. Quỹ thưởng nhóm: chỉ có khi đã đặt chỉ tiêu VÀ doanh số nhóm (đủ, gồm ngoài giờ)
    --    đạt chỉ tiêu. Quỹ tính trên doanh số đã TRỪ đơn ngoài giờ.
    IF v_group_target > 0 AND v_group_sales >= v_group_target THEN
        v_group_fund := ROUND((v_group_sales - v_group_ot_sales) * v_group_rate / 100, 0);
    ELSE
        v_group_fund := 0;
    END IF;

    -- D. Từng NVKD.
    -- Ưu tiên commission_tiers từ sales_targets (theo tháng), fallback về profiles
    RETURN QUERY
    WITH rep_sales AS (
        SELECT
            p.id as user_id,
            p.full_name,
            COALESCE(
                (SELECT st.commission_tiers FROM sales_targets st
                 WHERE st.entity_type = 'user'
                 AND st.entity_id = p.id
                 AND st.period_month = v_month
                 AND st.period_year = v_year
                 AND st.commission_tiers IS NOT NULL
                 ORDER BY st.created_at DESC NULLS LAST, st.id DESC
                 LIMIT 1),
                p.commission_tiers
            ) as effective_tiers,
            -- Doanh số ĐỦ (gồm ngoài giờ): dùng xác định mốc thưởng cá nhân
            COALESCE(SUM(o.total_amount_pre_vat), 0) as total_sales,
            COALESCE(SUM(o.total_amount_pre_vat)
                     FILTER (WHERE o.rework_of_order_id IS NULL AND is_overtime_order_approved(o.id, o.created_at)), 0) as ot_sales,
            -- Số đơn chia quỹ: không tính đơn sản xuất lại (setup_rework_orders.sql), không tính đơn ngoài giờ
            COUNT(o.id) FILTER (WHERE o.rework_of_order_id IS NULL AND NOT is_overtime_order_approved(o.id, o.created_at)) as order_count,
            COUNT(o.id) FILTER (WHERE o.rework_of_order_id IS NULL AND is_overtime_order_approved(o.id, o.created_at)) as ot_orders
        FROM orders o
        JOIN profiles p ON o.sales_rep_id = p.id
        WHERE o.status = 'HoanThanh'
        AND (
            -- Đơn cũ: theo created_at
            (o.created_at::DATE < v_transition_date
             AND o.created_at::DATE >= p_start_date
             AND o.created_at::DATE <= p_end_date)
            OR
            -- Đơn mới: theo completed_at
            (o.created_at::DATE >= v_transition_date
             AND o.completed_at IS NOT NULL
             AND o.completed_at::DATE >= p_start_date
             AND o.completed_at::DATE <= p_end_date)
        )
        AND (p_sales_rep_name IS NULL OR p.full_name = p_sales_rep_name)
        GROUP BY p.id, p.full_name, p.commission_tiers
    ),
    calc AS (
        SELECT
            rs.full_name,
            rs.total_sales,
            rs.ot_sales,
            rs.order_count,
            rs.ot_orders,
            rs.effective_tiers,
            -- Thưởng cá nhân theo mốc: đơn ngoài giờ tính như đơn thường
            calculate_personal_commission_hybrid(rs.total_sales, rs.effective_tiers) as personal_comm_val,
            -- Khoảng 1: chia theo tỉ lệ doanh số (đã bỏ đơn ngoài giờ ở cả tử và mẫu)
            CASE WHEN v_group_sales - v_group_ot_sales > 0
                 THEN ROUND(v_group_fund / 2 * (rs.total_sales - rs.ot_sales) / (v_group_sales - v_group_ot_sales), 0)
                 ELSE 0 END as comm_by_sales,
            -- Khoảng 2: chia theo tỉ lệ số đơn (đã bỏ đơn ngoài giờ)
            CASE WHEN v_group_orders > 0
                 THEN ROUND(v_group_fund / 2 * rs.order_count / v_group_orders, 0)
                 ELSE 0 END as comm_by_orders,
            -- Hoa hồng ngoài giờ
            ROUND(rs.ot_sales * v_ot_rate / 100, 0) as ot_comm
        FROM rep_sales rs
    )
    SELECT
        c.full_name,
        c.total_sales,
        c.personal_comm_val,
        v_group_sales,
        c.comm_by_sales + c.comm_by_orders,
        c.personal_comm_val + c.comm_by_sales + c.comm_by_orders + c.ot_comm,
        c.effective_tiers,
        v_group_target,
        v_group_rate,
        v_group_fund,
        c.order_count,
        v_group_orders,
        c.comm_by_sales,
        c.comm_by_orders,
        c.ot_sales,
        c.ot_orders,
        v_ot_rate,
        c.ot_comm,
        v_group_ot_sales
    FROM calc c;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION calculate_sales_commission(DATE, DATE, TEXT) TO authenticated;


-- ==============================================================================
-- Các đơn TẠO NGOÀI GIỜ trong kỳ kèm trạng thái duyệt — để giao diện gắn nhãn
-- "Ngoài giờ · Đã duyệt / Chưa duyệt" cho từng đơn mà KHÔNG phải tự tính giờ/ngày lễ
-- ở TypeScript. Cùng tập đơn (kỳ, NVKD) với hàm trên.
-- ==============================================================================
DROP FUNCTION IF EXISTS get_sales_overtime_order_ids(DATE, DATE, TEXT);  -- bản cũ (chưa có duyệt)
DROP FUNCTION IF EXISTS get_sales_overtime_orders(DATE, DATE, TEXT);

CREATE OR REPLACE FUNCTION get_sales_overtime_orders(
    p_start_date DATE,
    p_end_date DATE,
    p_sales_rep_name TEXT DEFAULT NULL
)
RETURNS TABLE (order_id UUID, is_approved BOOLEAN) AS $$
BEGIN
    RETURN QUERY
    SELECT o.id,
           EXISTS (SELECT 1 FROM order_overtime_approvals a WHERE a.order_id = o.id)
    FROM orders o
    JOIN profiles p ON o.sales_rep_id = p.id
    WHERE o.status = 'HoanThanh'
    AND o.rework_of_order_id IS NULL
    AND is_sales_overtime(o.created_at)
    AND (
        (o.created_at::DATE < '2026-03-01'::DATE
         AND o.created_at::DATE >= p_start_date
         AND o.created_at::DATE <= p_end_date)
        OR
        (o.created_at::DATE >= '2026-03-01'::DATE
         AND o.completed_at IS NOT NULL
         AND o.completed_at::DATE >= p_start_date
         AND o.completed_at::DATE <= p_end_date)
    )
    AND (p_sales_rep_name IS NULL OR p.full_name = p_sales_rep_name);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION get_sales_overtime_orders(DATE, DATE, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';

-- ==============================================================================
-- KIỂM TRA SAU KHI CHẠY (chạy riêng, đổi tháng nếu cần; nên dùng tháng >= 12/2026):
--   SELECT sales_rep_name, personal_sales, personal_comm,
--          overtime_order_count, overtime_sales, overtime_rate, overtime_comm,
--          completed_order_count, group_comm_sales, group_comm_orders, group_comm,
--          group_target, group_rate, group_bonus_fund, group_overtime_sales, total_comm
--   FROM calculate_sales_commission('2026-12-01', '2026-12-31');
-- - Tổng cột group_comm của các dòng phải bằng group_bonus_fund (lệch vài đồng do làm tròn).
-- - group_bonus_fund = (group_sales_total - group_overtime_sales) x group_rate / 100
--   (khi đạt chỉ tiêu). Ví dụ đơn ngoài giờ 10.000.000, rate 3, ĐÃ DUYỆT -> overtime_comm = 300.000.
--   Chưa duyệt thì overtime_* = 0 và đơn đó nằm trong quỹ/số đơn chia quỹ như đơn thường.
-- - Các tháng trước effective_from (mặc định 01/12/2026): overtime_* = 0, số liệu giống cũ.
-- ==============================================================================
