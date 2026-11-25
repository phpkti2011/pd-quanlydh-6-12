-- ==============================================================================
-- HOA HỒNG NGOÀI GIỜ CHO NVKD — nền tảng (bảng ngày lễ + cấu hình + hàm xét ngoài giờ)
--
-- QUY TẮC
--   Đơn được TẠO (orders.created_at, đổi sang giờ Việt Nam) trong khung
--   19:00 -> 08:00 hôm sau, hoặc vào Chủ nhật, hoặc vào ngày lễ  =>  "ngoài giờ".
--   Đơn ngoài giờ: NVKD hưởng thêm [rate]% doanh số CHƯA VAT của chính đơn đó
--   (mặc định 3%). Phần tính hoa hồng nằm ở calculate_sales_commission()
--   (update_sales_commission_completed_at.sql) — file này chỉ định nghĩa
--   "thế nào là ngoài giờ" và nơi lưu cấu hình.
--
--   ADMIN PHẢI DUYỆT: đơn tạo ngoài giờ chỉ được tính hoa hồng ngoài giờ khi Admin
--   đã bấm "Duyệt ngoài giờ" (thẻ đơn hàng hoặc Báo cáo đơn ngoài giờ). Chưa duyệt
--   thì đơn chạy như đơn THƯỜNG (vào mốc, vào quỹ nhóm, không được cộng 3%).
--   Duyệt hay không chỉ ảnh hưởng hoa hồng ngoài giờ, không ảnh hưởng quy trình đơn.
--   Có dòng trong order_overtime_approvals = đã duyệt; Admin bỏ duyệt = xoá dòng.
--
-- THỨ TỰ CHẠY (Supabase SQL Editor)
--   1. file này (setup_sales_overtime.sql)
--   2. update_sales_commission_completed_at.sql
--   3. rồi mới deploy giao diện
--
-- CẤU HÌNH: bảng app_settings, key 'sales_overtime_commission'
--   {"rate": 3, "effective_from": "2026-12-01"}
--   - rate           : % hoa hồng ngoài giờ, chỉnh ở Thiết lập KPI > Kinh doanh
--   - effective_from : đơn tạo trước ngày này KHÔNG tính ngoài giờ (để các tháng đã
--                      chốt không bị đổi số khi xem lại). Chỉnh trực tiếp trong
--                      app_settings nếu muốn áp sớm/muộn hơn.
--
-- Chạy lại file này an toàn (idempotent): không xoá dữ liệu ngày lễ, không đè cấu hình.
-- ==============================================================================


-- ------------------------------------------------------------------------------
-- 1. Bảng ngày lễ (admin tự nhập: lễ, Tết, ngày nghỉ bù...)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.holidays (
    holiday_date DATE PRIMARY KEY,
    name         TEXT,
    created_at   TIMESTAMPTZ DEFAULT NOW()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.holidays TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.holidays TO service_role;

ALTER TABLE public.holidays ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated read holidays" ON public.holidays;
CREATE POLICY "Authenticated read holidays" ON public.holidays
    FOR SELECT USING (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "Admin write holidays" ON public.holidays;
CREATE POLICY "Admin write holidays" ON public.holidays
    FOR ALL USING (public.is_admin_safe()) WITH CHECK (public.is_admin_safe());


-- ------------------------------------------------------------------------------
-- 1b. Đơn ngoài giờ ĐÃ được Admin duyệt (có dòng = đã duyệt)
--     Ghi qua RPC set_order_overtime_approval (kiểm tra Admin + đơn đủ điều kiện).
--     NVKD sửa được đơn của mình nên KHÔNG để cờ duyệt nằm trên bảng orders:
--     bảng riêng này chỉ Admin ghi được.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.order_overtime_approvals (
    order_id    UUID PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
    approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    approved_at TIMESTAMPTZ DEFAULT NOW()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.order_overtime_approvals TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.order_overtime_approvals TO service_role;

ALTER TABLE public.order_overtime_approvals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated read overtime approvals" ON public.order_overtime_approvals;
CREATE POLICY "Authenticated read overtime approvals" ON public.order_overtime_approvals
    FOR SELECT USING (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "Admin write overtime approvals" ON public.order_overtime_approvals;
CREATE POLICY "Admin write overtime approvals" ON public.order_overtime_approvals
    FOR ALL USING (public.is_admin_safe()) WITH CHECK (public.is_admin_safe());


-- ------------------------------------------------------------------------------
-- 2. Cấu hình mặc định (không đè nếu đã có)
-- ------------------------------------------------------------------------------
INSERT INTO public.app_settings (key, value)
VALUES ('sales_overtime_commission', '{"rate": 3, "effective_from": "2026-12-01"}'::jsonb)
ON CONFLICT (key) DO NOTHING;


-- ------------------------------------------------------------------------------
-- 3. Hàm xét "ngoài giờ" — NƠI DUY NHẤT định nghĩa khái niệm này.
--    Không chép lại điều kiện giờ/Chủ nhật/ngày lễ sang hàm khác hay sang TypeScript.
--    SECURITY DEFINER để NVKD (không có quyền đọc holidays rộng) vẫn gọi được từ RPC.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_sales_overtime(p_ts TIMESTAMPTZ)
RETURNS BOOLEAN AS $$
DECLARE
    v_local TIMESTAMP;
    v_from  DATE;
BEGIN
    IF p_ts IS NULL THEN
        RETURN FALSE;
    END IF;

    -- Luôn đổi sang giờ VN, không phụ thuộc múi giờ của session (Supabase mặc định UTC).
    v_local := p_ts AT TIME ZONE 'Asia/Ho_Chi_Minh';

    -- Đơn tạo trước effective_from không bao giờ là ngoài giờ (không đổi số tháng đã chốt).
    SELECT (value->>'effective_from')::DATE INTO v_from
    FROM public.app_settings WHERE key = 'sales_overtime_commission';
    v_from := COALESCE(v_from, DATE '2026-12-01');
    IF v_local::DATE < v_from THEN
        RETURN FALSE;
    END IF;

    RETURN EXTRACT(HOUR FROM v_local) >= 19          -- từ 19:00 tối
        OR EXTRACT(HOUR FROM v_local) < 8            -- đến trước 08:00 sáng
        OR EXTRACT(DOW  FROM v_local) = 0            -- Chủ nhật (cả ngày)
        OR EXISTS (SELECT 1 FROM public.holidays h  -- ngày lễ (cả ngày)
                   WHERE h.holiday_date = v_local::DATE);
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public;

GRANT EXECUTE ON FUNCTION public.is_sales_overtime(TIMESTAMPTZ) TO authenticated;


-- ------------------------------------------------------------------------------
-- 4. Đơn ngoài giờ ĐÃ DUYỆT — cái mà calculate_sales_commission() dùng.
--    is_sales_overtime() chỉ trả lời "đơn tạo ngoài giờ" (ứng viên, chờ duyệt);
--    hàm này thêm điều kiện "Admin đã duyệt". Người gọi tự loại đơn sản xuất lại.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_overtime_order_approved(p_order_id UUID, p_ts TIMESTAMPTZ)
RETURNS BOOLEAN AS $$
    SELECT public.is_sales_overtime(p_ts)
       AND EXISTS (SELECT 1 FROM public.order_overtime_approvals a WHERE a.order_id = p_order_id);
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

GRANT EXECUTE ON FUNCTION public.is_overtime_order_approved(UUID, TIMESTAMPTZ) TO authenticated;


-- ------------------------------------------------------------------------------
-- 5. Admin duyệt / bỏ duyệt một đơn. Chỉ Admin; chỉ duyệt được đơn thật sự tạo
--    ngoài giờ (không phải đơn SX lại, có NVKD phụ trách). Bỏ duyệt thì xoá dòng.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_order_overtime_approval(p_order_id UUID, p_approved BOOLEAN)
RETURNS VOID AS $$
DECLARE
    v_created TIMESTAMPTZ;
    v_rework  UUID;
    v_rep     UUID;
BEGIN
    IF NOT public.is_admin_safe() THEN
        RAISE EXCEPTION 'Chỉ Admin được duyệt đơn ngoài giờ';
    END IF;

    SELECT o.created_at, o.rework_of_order_id, o.sales_rep_id
    INTO v_created, v_rework, v_rep
    FROM public.orders o WHERE o.id = p_order_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Không tìm thấy đơn hàng';
    END IF;

    IF p_approved THEN
        IF v_rework IS NOT NULL OR v_rep IS NULL OR NOT public.is_sales_overtime(v_created) THEN
            RAISE EXCEPTION 'Đơn này không phải đơn ngoài giờ (hoặc chưa có NVKD phụ trách) nên không duyệt được';
        END IF;
        INSERT INTO public.order_overtime_approvals (order_id, approved_by, approved_at)
        VALUES (p_order_id, auth.uid(), NOW())
        ON CONFLICT (order_id) DO UPDATE SET approved_by = auth.uid(), approved_at = NOW();
    ELSE
        DELETE FROM public.order_overtime_approvals WHERE order_id = p_order_id;
    END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

GRANT EXECUTE ON FUNCTION public.set_order_overtime_approval(UUID, BOOLEAN) TO authenticated;


-- ------------------------------------------------------------------------------
-- 6. Thẻ đơn hàng: với một danh sách đơn, trả về những đơn tạo ngoài giờ kèm trạng
--    thái duyệt. Đơn KHÔNG có trong kết quả = đơn thường (thẻ không hiện gì).
--    Giữ quyền người gọi (RLS orders vẫn áp dụng).
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_order_overtime_info(p_order_ids UUID[])
RETURNS TABLE (
    order_id         UUID,
    is_approved      BOOLEAN,
    approved_at      TIMESTAMPTZ,
    approved_by_name TEXT
) AS $$
    SELECT o.id,
           (a.order_id IS NOT NULL),
           a.approved_at,
           pr.full_name::TEXT
    FROM public.orders o
    LEFT JOIN public.order_overtime_approvals a ON a.order_id = o.id
    LEFT JOIN public.profiles pr ON pr.id = a.approved_by
    WHERE o.id = ANY(p_order_ids)
      AND o.rework_of_order_id IS NULL
      AND o.sales_rep_id IS NOT NULL
      AND public.is_sales_overtime(o.created_at);
$$ LANGUAGE sql STABLE;

GRANT EXECUTE ON FUNCTION public.get_order_overtime_info(UUID[]) TO authenticated;


-- ------------------------------------------------------------------------------
-- 7. Báo cáo đơn ngoài giờ: các đơn TẠO trong khoảng ngày (theo ngày giờ VN), trừ
--    đơn Hủy và đơn SX lại, kèm trạng thái duyệt. Lọc theo ngày TẠO đơn (lúc tư vấn);
--    cột completed_at cho biết đơn rơi vào tháng tính thưởng nào.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_overtime_orders_report(p_start_date DATE, p_end_date DATE)
RETURNS TABLE (
    order_id             UUID,
    order_code           TEXT,
    customer_name        TEXT,
    sales_rep_name       TEXT,
    total_amount_pre_vat NUMERIC,
    order_status         TEXT,
    created_at           TIMESTAMPTZ,
    completed_at         TIMESTAMPTZ,
    is_approved          BOOLEAN,
    approved_at          TIMESTAMPTZ,
    approved_by_name     TEXT
) AS $$
    SELECT o.id,
           o.order_code::TEXT,
           c.name::TEXT,
           p.full_name::TEXT,
           COALESCE(o.total_amount_pre_vat, 0)::NUMERIC,
           o.status::TEXT,
           o.created_at,
           o.completed_at,
           (a.order_id IS NOT NULL),
           a.approved_at,
           ap.full_name::TEXT
    FROM public.orders o
    JOIN public.profiles p ON p.id = o.sales_rep_id
    LEFT JOIN public.customers c ON c.id = o.customer_id
    LEFT JOIN public.order_overtime_approvals a ON a.order_id = o.id
    LEFT JOIN public.profiles ap ON ap.id = a.approved_by
    WHERE o.rework_of_order_id IS NULL
      AND o.status::TEXT <> 'Huy'
      AND (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::DATE BETWEEN p_start_date AND p_end_date
      AND public.is_sales_overtime(o.created_at)
    ORDER BY o.created_at DESC;
$$ LANGUAGE sql STABLE;

GRANT EXECUTE ON FUNCTION public.get_overtime_orders_report(DATE, DATE) TO authenticated;

NOTIFY pgrst, 'reload schema';


-- ==============================================================================
-- KIỂM TRA SAU KHI CHẠY (chạy riêng, giờ ghi theo giờ Việt Nam, +07).
-- Các mốc dưới đây đều sau effective_from (01/12/2026); ngày trước đó luôn = false.
--   SELECT '2026-12-07 18:59+07'::timestamptz AS t, is_sales_overtime('2026-12-07 18:59+07') AS ngoai_gio  -- thứ Hai: false
--   UNION ALL SELECT '2026-12-07 19:00+07', is_sales_overtime('2026-12-07 19:00+07')                       -- true
--   UNION ALL SELECT '2026-12-08 07:59+07', is_sales_overtime('2026-12-08 07:59+07')                       -- true
--   UNION ALL SELECT '2026-12-08 08:00+07', is_sales_overtime('2026-12-08 08:00+07')                       -- false
--   UNION ALL SELECT '2026-12-06 10:00+07', is_sales_overtime('2026-12-06 10:00+07')                       -- Chủ nhật: true
--   UNION ALL SELECT '2026-12-08 00:30+07', is_sales_overtime('2026-12-07 17:30+00');                      -- = 00:30 VN: true
--
-- Ngày lễ: INSERT INTO holidays (holiday_date, name) VALUES ('2026-12-09', 'thử');
--   rồi is_sales_overtime('2026-12-09 10:00+07') phải = true. Xong xoá dòng thử:
--   DELETE FROM holidays WHERE name = 'thử';
--
-- Duyệt (cần đăng nhập Admin nên thử trên giao diện): đơn tạo 07/12/2026 20:00 hiện
--   nhãn "Ngoài giờ · Chưa duyệt" trên thẻ đơn; Admin bấm Duyệt -> nhãn "Đã duyệt".
--   SELECT * FROM order_overtime_approvals;  -- phải có dòng của đơn đó
--   Calculate_sales_commission chỉ tính 3% cho đơn có dòng ở bảng này.
--   NVKD bấm duyệt (gọi RPC) phải báo lỗi "Chỉ Admin được duyệt đơn ngoài giờ".
-- ==============================================================================
