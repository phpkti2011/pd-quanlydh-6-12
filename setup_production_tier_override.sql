-- ==============================================================================
-- HỆ SỐ THƯỞNG SẢN XUẤT RIÊNG TỪNG NGƯỜI (Thưởng HHSX)
--
-- QUY TẮC
--   Mặc định mọi người ăn hệ số theo mốc doanh số công ty (get_production_tier_rate).
--   1. Quản lý sản xuất (role QuanLySanXuat): hệ số = LỚN HƠN giữa mức sàn (100%)
--      và mốc công ty đạt. Áp dụng từ tháng 'effective_from' trở đi.
--      Admin KHÔNG chỉnh tay cho vị trí này.
--   2. Người khác: Admin được CHỌN một mốc trong bảng mốc thưởng sản xuất của
--      tháng đó, chỉ cho đúng tháng đó. Không chọn = theo mốc công ty.
--   Khoản trừ sai hỏng vẫn trừ SAU hệ số, như cũ.
--
-- THỨ TỰ CHẠY (Supabase SQL Editor)
--   1. file này (setup_production_tier_override.sql)
--   2. fix_stage_rate_no_fallback.sql  (get_staff_commission_rows gọi hàm ở file này)
--      KHÔNG chạy lại backfill_commission_stages_zero.sql.
--   3. rồi mới deploy giao diện
--
-- CẤU HÌNH: bảng app_settings, key 'production_manager_tier'
--   {"min_pct": 100, "effective_from": "2026-12-01"}
--   Chỉnh ở Thiết lập KPI > Sản xuất. Muốn áp cho tháng sớm hơn thì đổi effective_from.
--
-- Chạy lại file này an toàn: không xoá mốc đã chọn, không đè cấu hình.
-- ==============================================================================


-- ------------------------------------------------------------------------------
-- 1. Bảng mốc Admin chọn riêng cho từng người theo tháng
--    Ghi qua RPC set_production_tier_override. RLS chỉ Admin đọc/ghi trực tiếp;
--    người khác xem phần của mình qua RPC get_production_tier_adjustments.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.production_tier_overrides (
    user_id      UUID    NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    period_month INT     NOT NULL CHECK (period_month BETWEEN 1 AND 12),
    period_year  INT     NOT NULL,
    tier_pct     NUMERIC NOT NULL CHECK (tier_pct >= 0),
    note         TEXT,
    updated_by   UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    updated_at   TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY (user_id, period_year, period_month)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.production_tier_overrides TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.production_tier_overrides TO service_role;

ALTER TABLE public.production_tier_overrides ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admin manage production tier overrides" ON public.production_tier_overrides;
CREATE POLICY "Admin manage production tier overrides" ON public.production_tier_overrides
    FOR ALL USING (public.is_admin_safe()) WITH CHECK (public.is_admin_safe());


-- ------------------------------------------------------------------------------
-- 2. Cấu hình mức sàn Quản lý sản xuất (không đè nếu đã có)
-- ------------------------------------------------------------------------------
INSERT INTO public.app_settings (key, value)
VALUES ('production_manager_tier', '{"min_pct": 100, "effective_from": "2026-12-01"}'::jsonb)
ON CONFLICT (key) DO NOTHING;


-- ------------------------------------------------------------------------------
-- 3. Mức sàn Quản lý sản xuất của một tháng. NULL = tháng đó chưa áp dụng.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.production_manager_floor(p_month INT, p_year INT)
RETURNS NUMERIC AS $$
DECLARE
    v_cfg  JSONB;
    v_from DATE;
BEGIN
    SELECT value INTO v_cfg FROM public.app_settings WHERE key = 'production_manager_tier';
    v_from := COALESCE((v_cfg->>'effective_from')::DATE, DATE '2026-12-01');

    -- So theo THÁNG: đặt ngày giữa tháng thì vẫn áp cho cả tháng đó.
    IF make_date(p_year, p_month, 1) < date_trunc('month', v_from)::DATE THEN
        RETURN NULL;
    END IF;

    RETURN COALESCE((v_cfg->>'min_pct')::NUMERIC, 100);
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public;


-- ------------------------------------------------------------------------------
-- 4. Hệ số áp dụng cho MỘT người — NƠI DUY NHẤT chứa quy tắc.
--    get_staff_commission_rows gọi hàm này. Không chép điều kiện sang hàm khác
--    hay sang TypeScript. Client không được gọi thẳng (lộ mốc của người khác).
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.staff_production_tier_pct(
    p_user_id     UUID,
    p_role        TEXT,
    p_company_pct NUMERIC,
    p_period      DATE
)
RETURNS NUMERIC AS $$
    SELECT CASE
        -- GREATEST bỏ qua NULL: tháng chưa áp dụng mức sàn thì ra đúng mốc công ty
        WHEN p_role = 'QuanLySanXuat' THEN
            GREATEST(
                p_company_pct,
                public.production_manager_floor(
                    EXTRACT(MONTH FROM p_period)::INT,
                    EXTRACT(YEAR  FROM p_period)::INT
                )
            )
        ELSE
            COALESCE(
                (SELECT o.tier_pct
                 FROM public.production_tier_overrides o
                 WHERE o.user_id = p_user_id
                   AND o.period_month = EXTRACT(MONTH FROM p_period)::INT
                   AND o.period_year  = EXTRACT(YEAR  FROM p_period)::INT),
                p_company_pct
            )
    END;
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;


-- ------------------------------------------------------------------------------
-- 5. Admin chọn mốc cho một người trong một tháng. p_tier_pct NULL = về theo KPI.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_production_tier_override(
    p_user_id  UUID,
    p_month    INT,
    p_year     INT,
    p_tier_pct NUMERIC,
    p_note     TEXT DEFAULT NULL
)
RETURNS VOID AS $$
DECLARE
    v_role TEXT;
BEGIN
    IF NOT public.is_admin_safe() THEN
        RAISE EXCEPTION 'Chỉ Admin được chỉnh hệ số thưởng sản xuất';
    END IF;

    IF p_tier_pct IS NULL THEN
        DELETE FROM public.production_tier_overrides
        WHERE user_id = p_user_id AND period_month = p_month AND period_year = p_year;
        RETURN;
    END IF;

    SELECT p.role::TEXT INTO v_role FROM public.profiles p WHERE p.id = p_user_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Không tìm thấy nhân viên';
    END IF;
    IF v_role = 'QuanLySanXuat' THEN
        RAISE EXCEPTION 'Quản lý sản xuất dùng mức cố định, không chỉnh tay';
    END IF;

    -- Chỉ chọn được % đang có trong bảng mốc của tháng. Lấy danh sách từ chính hàm
    -- tóm tắt (mốc riêng của tháng, không có thì mốc chung), không chép lại cách chọn.
    IF NOT EXISTS (
        SELECT 1
        FROM public.get_production_commission_summary(p_month, p_year) s,
             jsonb_array_elements(COALESCE(s.all_tiers, '[]'::jsonb)) t
        WHERE (t->>'rate')::NUMERIC = p_tier_pct
    ) THEN
        RAISE EXCEPTION 'Mức % %% không có trong bảng mốc thưởng sản xuất tháng %/%', p_tier_pct, p_month, p_year;
    END IF;

    INSERT INTO public.production_tier_overrides
        (user_id, period_month, period_year, tier_pct, note, updated_by, updated_at)
    VALUES
        (p_user_id, p_month, p_year, p_tier_pct, NULLIF(TRIM(p_note), ''), auth.uid(), NOW())
    ON CONFLICT (user_id, period_year, period_month) DO UPDATE
        SET tier_pct   = EXCLUDED.tier_pct,
            note       = EXCLUDED.note,
            updated_by = EXCLUDED.updated_by,
            updated_at = EXCLUDED.updated_at;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;


-- ------------------------------------------------------------------------------
-- 6. Cho giao diện gắn nhãn và nút sửa trên báo cáo Thưởng HHSX.
--    Admin, Kế toán: mọi người, kèm ghi chú. Người khác: chỉ của mình, không ghi chú.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_production_tier_adjustments(p_month INT, p_year INT)
RETURNS TABLE (
    user_id           UUID,
    full_name         TEXT,
    user_role         TEXT,
    is_deleted        BOOLEAN,
    override_pct      NUMERIC,   -- mốc Admin đã chọn, NULL = theo KPI
    manager_floor_pct NUMERIC,   -- mức sàn nếu là Quản lý SX và tháng đã áp dụng
    note              TEXT
) AS $$
DECLARE
    v_view_all BOOLEAN;
    v_floor    NUMERIC;
BEGIN
    SELECT COALESCE((SELECT me.role::TEXT IN ('Admin', 'KeToan')
                     FROM public.profiles me WHERE me.id = auth.uid()), FALSE)
    INTO v_view_all;

    v_floor := public.production_manager_floor(p_month, p_year);

    RETURN QUERY
    SELECT p.id,
           p.full_name::TEXT,
           p.role::TEXT,
           (p.deleted_at IS NOT NULL),
           CASE WHEN p.role::TEXT = 'QuanLySanXuat' THEN NULL ELSE o.tier_pct END,
           CASE WHEN p.role::TEXT = 'QuanLySanXuat' THEN v_floor END,
           CASE WHEN v_view_all THEN o.note END
    FROM public.profiles p
    LEFT JOIN public.production_tier_overrides o
           ON o.user_id = p.id AND o.period_month = p_month AND o.period_year = p_year
    WHERE p.role::TEXT <> 'NhanVienKinhDoanh'
      AND (v_view_all OR p.id = auth.uid());
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public;


-- ------------------------------------------------------------------------------
-- 7. Quyền gọi
-- ------------------------------------------------------------------------------
-- Hai hàm nội bộ: chỉ hàm SECURITY DEFINER khác gọi.
REVOKE ALL ON FUNCTION public.production_manager_floor(INT, INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.staff_production_tier_pct(UUID, TEXT, NUMERIC, DATE) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.set_production_tier_override(UUID, INT, INT, NUMERIC, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_production_tier_adjustments(INT, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_production_tier_override(UUID, INT, INT, NUMERIC, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_production_tier_adjustments(INT, INT) TO authenticated;

NOTIFY pgrst, 'reload schema';


-- ==============================================================================
-- KIỂM TRA SAU KHI CHẠY (chạy riêng, sau khi đã chạy cả fix_stage_rate_no_fallback.sql)
--   Quản lý SX, tháng 12: mốc công ty 70% -> 100; mốc 150% -> 150.
--     SELECT staff_production_tier_pct(gen_random_uuid(), 'QuanLySanXuat', 70,  '2026-12-01'),  -- 100
--            staff_production_tier_pct(gen_random_uuid(), 'QuanLySanXuat', 150, '2026-12-01'),  -- 150
--            staff_production_tier_pct(gen_random_uuid(), 'QuanLySanXuat', 70,  '2026-11-01'),  -- 70
--            staff_production_tier_pct(gen_random_uuid(), 'NhanVienSanXuat', 70, '2026-12-01'); -- 70
--
--   Hệ số từng người trong tháng:
--     SELECT DISTINCT full_name, tier_percentage
--     FROM get_staff_commission_rows('2026-12-01', '2026-12-31') ORDER BY 1;
-- ==============================================================================
