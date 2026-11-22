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
-- ==============================================================================
