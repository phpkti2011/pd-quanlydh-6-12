import { supabase } from './supabaseClient';
import { Order, OrderStatus, ReworkLink, OrderOvertimeInfo } from '../types';
import { REWORK_TAB } from '../constants';
import { prevMonthRange } from '../utils/tabCounts';
import { applySubTabFilter } from '../utils/tabFilters';

/**
 * Gắn liên kết đơn sản xuất lại cho một danh sách đơn (xem setup_rework_orders.sql):
 *   - đơn làm lại  -> order.rework_of = đơn gốc
 *   - đơn gốc      -> order.reworks  = các đơn làm lại của nó
 * Dùng MỘT truy vấn phụ thay cho embed tự tham chiếu (orders!rework_of_order_id):
 * PostgREST không phân biệt được chiều cha/con trên khoá ngoại tự trỏ về chính
 * bảng, dễ trả lỗi PGRST201 làm cả danh sách không tải được. Lỗi ở đây chỉ
 * ghi log, danh sách vẫn hiện (thiếu chip liên kết) thay vì trắng màn hình.
 */
async function attachReworkLinks(orders: Order[]): Promise<Order[]> {
    if (!orders.length) return orders;
    const ids = orders.map(o => o.id);
    const parentIds = [...new Set(orders.map(o => o.rework_of_order_id).filter((v): v is string => !!v))];
    const orParts = [`rework_of_order_id.in.(${ids.join(',')})`];
    if (parentIds.length) orParts.push(`id.in.(${parentIds.join(',')})`);

    const { data, error } = await supabase
        .from('orders')
        .select('id, order_code, status, created_at, rework_of_order_id')
        .or(orParts.join(','));
    if (error) {
        console.error('attachReworkLinks:', error);
        return orders;
    }

    const rows = (data || []) as ReworkLink[];
    const byId = new Map(rows.map(r => [r.id, r]));
    const childrenOf = new Map<string, ReworkLink[]>();
    for (const r of rows) {
        if (!r.rework_of_order_id) continue;
        const list = childrenOf.get(r.rework_of_order_id) || [];
        list.push(r);
        childrenOf.set(r.rework_of_order_id, list);
    }
    for (const o of orders) {
        o.rework_of = o.rework_of_order_id ? (byId.get(o.rework_of_order_id) || null) : null;
        o.reworks = (childrenOf.get(o.id) || [])
            .sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''));
    }
    return orders;
}

// CSDL chưa có hàm ngoài giờ (chưa chạy setup_sales_overtime.sql): thôi gọi cho
// đến khi tải lại trang.
let overtimeRpcMissing = false;

/**
 * Trạng thái duyệt "ngoài giờ" theo mã đơn (xem setup_sales_overtime.sql).
 * Việc đơn nào là ngoài giờ do CSDL quyết định (RPC get_order_overtime_info) — đừng tự
 * tính giờ/Chủ nhật/ngày lễ ở TypeScript. Đơn không có trong kết quả = đơn thường.
 * Trả về null khi không đọc được (nơi gọi giữ nguyên thông tin đang có).
 */
async function fetchOvertimeInfo(ids: string[]): Promise<Map<string, OrderOvertimeInfo> | null> {
    if (overtimeRpcMissing) return null;
    if (!ids.length) return new Map();

    const { data, error } = await supabase.rpc('get_order_overtime_info', { p_order_ids: ids });
    if (error) {
        if (error.code === 'PGRST202') overtimeRpcMissing = true;
        console.error('fetchOvertimeInfo:', error);
        return null;
    }

    return new Map(
        ((data || []) as Array<OrderOvertimeInfo & { order_id: string }>).map(r => [r.order_id, {
            is_approved: !!r.is_approved,
            approved_at: r.approved_at,
            approved_by_name: r.approved_by_name,
        }])
    );
}

/** Một dòng Báo cáo đơn ngoài giờ (RPC get_overtime_orders_report). */
export interface OvertimeReportRow {
    order_id: string;
    order_code: string;
    customer_name: string | null;
    sales_rep_name: string | null;
    total_amount_pre_vat: number;
    order_status: string;
    created_at: string;
    completed_at: string | null;
    is_approved: boolean;
    approved_at: string | null;
    approved_by_name: string | null;
}

/**
 * Bản nháp đơn sản xuất lại, chép từ đơn đang xem (`source`) và treo vào đơn gốc
 * tận cùng (`root`). Khách không trả tiền: mọi khoản tiền/phí = 0, thanh toán coi
 * như xong để không lọt vào Công nợ / Cần thu. KHÔNG gửi order_code — trigger
 * set_order_code sinh <mã gốc>-L{n}.
 */
export function buildReworkDraft(source: Order, root: { id: string }): Partial<Order> {
    return {
        rework_of_order_id: root.id,
        rework_reason: '',
        rework_cost: 0,

        customer_id: source.customer_id,
        customer: source.customer,
        sales_rep_id: source.sales_rep_id,
        description: source.description,
        notes: source.notes,
        delivery_address: source.delivery_address,
        outsource_note: source.outsource_note,

        has_design: !!source.has_design,
        has_large_print: !!source.has_large_print,
        has_be_demi: !!source.has_be_demi,
        has_gia_cong_ngoai: !!source.has_gia_cong_ngoai,
        has_ep_kim: !!source.has_ep_kim,
        has_can_mang: !!source.has_can_mang,
        design_fee: 0,
        large_print_fee: 0,
        be_demi_fee: 0,
        gia_cong_ngoai_fee: 0,
        ep_kim_fee: 0,
        can_mang_fee: 0,

        total_amount_pre_vat: 0,
        vat_rate: 0,
        vat_amount: 0,
        total_amount: 0,
        deposit_amount: 0,
        remaining_amount: 0,
        payment_status: 'DaThanhToan',
        is_urgent: false,
        status: 'Moi',
    };
}

/** Một dòng kết quả tra mã chuyển khoản (chỉ các cột cần hiển thị). */
export interface TransferLookupRow {
    id: string;
    order_code: string;
    payment_random_code?: string | null;
    status: string;
    payment_status: string;
    total_amount: number;
    deposit_amount: number;
    created_at: string;
    customer?: { code?: string; name?: string } | null;
    sales_rep?: { full_name?: string } | null;
}

export const orderService = {

    // ... (getById, getOrders remain same)

    // GET order by ID
    async getById(id: string) {
        const { data, error } = await supabase
            .from('orders')
            .select(`
        *,
        customer:customer_id (*),
        sales_rep:sales_rep_id (*),
        participants:order_process_participants (*, user:profiles(full_name)),
        payment_confirmed_by_user:profiles!payment_confirmed_by(full_name)
      `)
            .eq('id', id)
            .single();

        if (error) throw error;
        await attachReworkLinks([data as Order]);
        const order = data as Order;
        order.overtime = (!order.rework_of_order_id && (await fetchOvertimeInfo([order.id]))?.get(order.id)) || null;
        return data as Order;
    },

    // Tra đơn theo nội dung chuyển khoản. Nhận cả đoạn sao kê dán nguyên: tách token rồi
    // khớp với payment_random_code (đơn TK thường) hoặc order_code (đơn VAT: "TT DH <mã đơn>").
    // Cố ý KHÔNG lọc tháng/trạng thái — kế toán cần thấy cả đơn cũ, đơn đã hủy.
    async findByTransferContent(text: string): Promise<TransferLookupRow[]> {
        const tokens = Array.from(new Set(
            text.toUpperCase().split(/[^A-Z0-9]+/).filter(t => t.length >= 4)
        )).slice(0, 20);
        if (tokens.length === 0) return [];

        // Token chỉ gồm [A-Z0-9] nên ghép thẳng vào chuỗi .or() là an toàn
        const list = tokens.join(',');
        const { data, error } = await supabase
            .from('orders')
            .select('id, order_code, payment_random_code, status, payment_status, total_amount, deposit_amount, created_at, customer:customer_id(code, name), sales_rep:sales_rep_id(full_name)')
            .is('rework_of_order_id', null)
            .or(`payment_random_code.in.(${list}),order_code.in.(${list})`)
            .order('created_at', { ascending: false })
            .limit(20);

        if (error) throw error;
        return (data || []) as unknown as TransferLookupRow[];
    },

    // GET orders by Customer
    async getOrdersByCustomer(customerId: string) {
        // Handle KH code needing to be resolved if we only stored ID, but orders store customer_id as UUID.
        // Assuming passed ID is UUID. If it's KH code, we might need a join or lookup.
        // But usually we have the Customer Object from the parent component, so we have the UUID.
        const { data, error } = await supabase
            .from('orders')
            .select('*')
            .eq('customer_id', customerId)
            .order('created_at', { ascending: false });

        if (error) throw error;
        return data as Order[];
    },

    // GET orders with Tab Filtering + Pagination + Sales Rep Filter
    async getOrders(
        tab: string = 'Tất cả',
        page: number = 1,
        limit: number = 50,
        salesRepId?: string,
        additionalFilters?: {
            searchTerm?: string;
            fromDate?: string;
            toDate?: string;
            paymentVerifyStatus?: string;
            sortOrder?: string;
            filterMonth?: number; // 1-12
            filterYear?: number;  // e.g. 2026
            includeCarryOver?: boolean; // kèm đơn tháng liền trước chưa xong
            subTab?: string; // nút con đang chọn, xem utils/tabFilters.ts
            activeOnly?: boolean; // tab "Tất cả" của màn danh sách: chỉ đơn đang làm
            countOnly?: boolean; // chỉ đếm, không tải dòng nào
        }
    ) {
        const countOnly = !!additionalFilters?.countOnly;
        const columns = countOnly ? 'id' : `
                *,
                customer:customer_id (id, code, name),
                sales_rep:sales_rep_id (id, full_name),
                participants:order_process_participants (*, user:profiles(full_name)),
                payment_confirmed_by_user:profiles!payment_confirmed_by(full_name)
            `;
        let query: any = supabase
            .from('orders')
            .select(columns, { count: 'exact', head: countOnly });

        // Apply Sales Rep Filter (Server-side)
        if (salesRepId && salesRepId !== 'all') {
            query = query.eq('sales_rep_id', salesRepId);
        }

        // Apply Additional Filters
        if (additionalFilters) {
            const { searchTerm, fromDate, toDate, paymentVerifyStatus, sortOrder, filterMonth, filterYear, includeCarryOver } = additionalFilters;

            if (searchTerm) {
                // 1. Find matching customers first
                const { data: matchedCustomers } = await supabase
                    .from('customers')
                    .select('id')
                    .or(`name.ilike.%${searchTerm}%,code.ilike.%${searchTerm}%`)
                    .limit(50); // Limit to avoid massive URL length

                let orString = `order_code.ilike.%${searchTerm}%,description.ilike.%${searchTerm}%`;

                if (matchedCustomers && matchedCustomers.length > 0) {
                    const customerIds = matchedCustomers.map(c => c.id).join(',');
                    orString += `,customer_id.in.(${customerIds})`;
                }

                query = query.or(orString);
            }

            if (fromDate) {
                query = query.gte('created_at', `${fromDate}T00:00:00`);
            }
            if (toDate) {
                query = query.lte('created_at', `${toDate}T23:59:59`);
            }

            // Month/Year filter with TRANSITION LOGIC
            // ≤ Feb 2026: old method (created_at)
            // ≥ Mar 2026: completed tab uses completed_at + created_at >= March 1
            if (!fromDate && !toDate && filterMonth && filterYear) {
                const startOfMonth = new Date(filterYear, filterMonth - 1, 1);
                const endOfMonth = new Date(filterYear, filterMonth, 0, 23, 59, 59);
                const isCompletedTab = tab === 'Đã hoàn thành' || tab === 'Hoàn thành';
                const isNewMethod = filterYear > 2026 || (filterYear === 2026 && filterMonth >= 3);

                if (isCompletedTab && isNewMethod) {
                    // New method: filter by completed_at, only orders created >= March 2026
                    query = query.gte('completed_at', startOfMonth.toISOString());
                    query = query.lte('completed_at', endOfMonth.toISOString());
                    query = query.gte('created_at', '2026-03-01T00:00:00.000Z');
                } else if (includeCarryOver && !searchTerm) {
                    // Gồm đơn tồn: (đơn tạo trong tháng đang chọn) HOẶC (đơn tháng liền
                    // trước chưa xong). Đơn tháng trước đã HoanThanh/Huy thì không kéo
                    // theo, nếu không tab "Đã hoàn thành"/"Đã hủy" sẽ phình gấp đôi.
                    // Bỏ qua khi đang tìm kiếm: search đã chiếm tham số or= của truy vấn.
                    const { prevStart, prevEnd } = prevMonthRange(filterMonth, filterYear);
                    query = query.or(
                        `and(created_at.gte.${startOfMonth.toISOString()},created_at.lte.${endOfMonth.toISOString()}),` +
                        `and(created_at.gte.${prevStart.toISOString()},created_at.lte.${prevEnd.toISOString()},status.not.in.("HoanThanh","Huy"))`
                    );
                } else {
                    // Old method: filter by created_at
                    query = query.gte('created_at', startOfMonth.toISOString());
                    query = query.lte('created_at', endOfMonth.toISOString());
                }
            }

            if (paymentVerifyStatus && paymentVerifyStatus !== 'all') {
                if (paymentVerifyStatus === 'verified') {
                    query = query.eq('payment_confirmed', true);
                } else if (paymentVerifyStatus === 'pending') {
                    query = query.eq('payment_confirmed', false);
                }
            }

            // Override Sort if needed
            if (sortOrder) {
                // getOrders already chains .order('created_at', { ascending: false }) initially.
                // Supabase applies order in sequence.
                // If we want to override, we should probably construct the query differently or rely on created_at being secondary.
                // But for now, let's support basic sorts.
                if (sortOrder === 'oldest') {
                    // Remove previous order? Not easily possible with chain API unless we rebuild.
                    // Actually, 'created_at' desc is default.
                    // For 'oldest', we want 'created_at' asc.
                    // Re-applying order might append?
                    // Let's assume we want to fix this fully later, but for now, rely on default or simple toggle.
                    // If 'oldest', we can try to chain .order('created_at', { ascending: true }) 
                    // BUT Supabase usually respects the first order? No, usually last or composite.
                    // Let's verify behavior or skip sort on server for now to avoid complexity, 
                    // BUT pagination depends on consistent sort. 
                    // Created_At Desc is safe default.
                }
            }
        }

        // If searching, ignore Tab filters to search globally
        const isSearching = !!additionalFilters?.searchTerm;

        // Tab "Tất cả" của màn danh sách chỉ hiện đơn đang làm. Chatbot AI gọi
        // getOrders('Tất cả') không bật activeOnly vì cần cả đơn đã xong.
        if (!isSearching && tab === 'Tất cả' && additionalFilters?.activeOnly) {
            query = query.not('status', 'in', '("HoanThanh","DaGiaoHang","Huy")');
        }

        if (!isSearching && tab !== 'Tất cả' && tab !== '📊 Tổng quan') {
            // Đơn sản xuất lại chỉ nằm ở tab riêng (và "Tất cả"). Chúng chép cờ
            // has_* từ đơn gốc nên nếu không chặn sẽ lọt vào tab Thiết Kế / Ép Kim...
            // Tab riêng không lọc trạng thái: switch bên dưới không có case cho nó.
            if (tab === REWORK_TAB) {
                query = query.not('rework_of_order_id', 'is', null);
            } else {
                query = query.is('rework_of_order_id', null);
            }

            // Map UI tabs to Statuses
            switch (tab) {
                case 'Chưa xử lý': // Legacy support if needed, or alias check
                case 'Nhận File':
                    // Include 'Moi' (New), 'TiepNhan', and 'NhanFile'
                    // This creates a bucket for everything from "Just Created" up to "Ready for Processing"
                    // Dùng .in() thay .or(): nhánh "gồm đơn tồn tháng trước" ở trên đã
                    // chiếm tham số or= của truy vấn, hai or= trong một query dễ sinh lỗi.
                    query = query.in('status', ['Moi', 'TiepNhan', 'NhanFile']);
                    break;
                case 'Xử lý File':
                    query = query.eq('status', 'XuLyFile');
                    break;
                case 'Bình File':
                    query = query.eq('status', 'BinhFile');
                    break;
                case 'In': // Matched with UI "In"
                    query = query.eq('status', 'In');
                    break;
                case 'Thành Phẩm':
                    query = query.eq('status', 'ThanhPham');
                    break;
                case 'Đóng gói':
                    query = query.eq('status', 'DongGoi');
                    break;
                case 'Chờ giao hàng':
                    query = query.eq('status', 'ChoGiaoHang');
                    break;
                case 'Đã giao hàng':
                    query = query.eq('status', 'DaGiaoHang');
                    break;
                case 'Đã hoàn thành':
                case 'Hoàn thành':
                    // Usually 'HoanThanh' or 'DaGiaoHang' depending on business logic, 
                    // but looking at App.tsx lines 364-365, "Đã hoàn thành" tab includes "DaGiaoHang" if status is HoanThanh? 
                    // Wait, App.tsx line 350 maps 'Đã hoàn thành' -> 'HoanThanh'.
                    // App.tsx line 364: if targetStatus === 'HoanThanh' return HoanThanh || DaGiaoHang.
                    // So we must include both here to match Client behavior.
                    query = query.in('status', ['HoanThanh', 'DaGiaoHang']);
                    break;
                case 'Gấp':
                    // Cùng công thức với số trên nút (utils/tabCounts.ts)
                    query = query.eq('is_urgent', true).not('status', 'in', '("HoanThanh","Huy")');
                    break;
                case 'Tạm ngưng':
                    query = query.eq('status', 'TamNgung');
                    break;
                case 'Đã hủy':
                case 'Hủy':
                    query = query.eq('status', 'Huy');
                    break;
                case 'Xuất hóa đơn':
                    query = query.gt('vat_amount', 0).neq('status', 'Huy');
                    break;

                // Task Tabs
                case 'Thiết Kế':
                    query = query.eq('has_design', true);
                    break;
                case 'In Khổ Lớn':
                    query = query.eq('has_large_print', true);
                    break;
                case 'Bế Demi':
                    query = query.eq('has_be_demi', true);
                    break;
                case 'Gia công ngoài':
                    query = query.eq('has_gia_cong_ngoai', true);
                    break;
                case 'Ép Kim':
                    query = query.eq('has_ep_kim', true);
                    break;

                // Legacy Groups if still used
                case 'In ấn': // Old group
                    query = query.in('status', ['BinhFile', 'In']);
                    break;
                case 'Gia công': // Old group
                    query = query.in('status', ['ThanhPham', 'DongGoi', 'ChoGiaoHang']);
                    break;
                case 'Giao hàng':
                    query = query.eq('status', 'GiaoHang');
                    break;
                case 'Kế toán':
                    break;
            }

            query = applySubTabFilter(query, tab, additionalFilters?.subTab);
        }

        if (countOnly) {
            const { count, error } = await query;
            if (error) throw error;
            return { data: [] as Order[], count: count || 0 };
        }

        // Apply Sort
        if (additionalFilters?.sortOrder === 'oldest') {
            query = query.order('created_at', { ascending: true });
        } else if (additionalFilters?.sortOrder === 'value_desc') {
            query = query.order('total_amount', { ascending: false });
        } else {
            // Default
            query = query.order('created_at', { ascending: false });
        }

        // Pagination
        const from = (page - 1) * limit;
        const to = from + limit - 1;
        query = query.range(from, to);

        const { data, error, count } = await query;
        if (error) throw error;
        const rows = (data || []) as Order[];
        await attachReworkLinks(rows);
        // Thông tin ngoài giờ KHÔNG gắn ở đây để danh sách hiện ngay (App.tsx tải sau)
        return { data: rows, count: count || 0 };
    },

    getOvertimeInfo: fetchOvertimeInfo,

    // Admin duyệt / bỏ duyệt hoa hồng ngoài giờ cho một đơn (RPC kiểm tra quyền Admin ở CSDL)
    async setOvertimeApproval(orderId: string, approved: boolean): Promise<void> {
        const { error } = await supabase.rpc('set_order_overtime_approval', {
            p_order_id: orderId,
            p_approved: approved,
        });
        if (error) throw error;
    },

    // Báo cáo các đơn tạo ngoài giờ trong khoảng ngày (YYYY-MM-DD, theo ngày giờ VN)
    async getOvertimeReport(startDate: string, endDate: string): Promise<OvertimeReportRow[]> {
        const { data, error } = await supabase.rpc('get_overtime_orders_report', {
            p_start_date: startDate,
            p_end_date: endDate,
        });
        if (error) throw error;
        return (data || []).map((r: any) => ({ ...r, total_amount_pre_vat: Number(r.total_amount_pre_vat) || 0 })) as OvertimeReportRow[];
    },

    // CREATE Order
    async createOrder(order: Partial<Order>) {
        const payload = { ...order } as any;

        // Remove Relations & UI fields
        delete payload.customer;
        delete payload.sales_rep;
        delete payload.participants;
        delete payload.payment_confirmed_by_user;
        // Liên kết sản xuất lại chỉ là dữ liệu gắn thêm ở client, không phải cột
        delete payload.rework_of;
        delete payload.reworks;
        delete payload.overtime;

        // Remove 'tags' which causes DB error
        delete payload.tags;

        console.log("Cleaned Payload Create:", payload);

        const { data, error } = await supabase
            .from('orders')
            .insert(payload)
            .select()
            .single();

        if (error) throw error;

        // Nhật ký ORDER_CREATE do trigger trg_audit_orders ghi (setup_audit_trail.sql),
        // kèm toàn bộ nội dung đơn lúc tạo.

        return data;
    },

    // UPDATE Order
    async updateOrder(id: string, updates: Partial<Order>) {
        const payload = { ...updates } as any;

        // Remove Relations & UI fields
        delete payload.customer;
        delete payload.sales_rep;
        delete payload.participants;
        delete payload.payment_confirmed_by_user;
        // Liên kết sản xuất lại chỉ là dữ liệu gắn thêm ở client, không phải cột
        delete payload.rework_of;
        delete payload.reworks;
        delete payload.overtime;

        // Remove 'tags' which causes DB error (Not in Schema)
        delete payload.tags;

        // Note: invoice_info IS in Schema, so we keep it.

        console.log("Cleaned Payload Update:", payload);

        // Fetch current status for logic
        const { data: currentOrder } = await supabase.from('orders').select('status').eq('id', id).single();

        const { data, error } = await supabase
            .from('orders')
            .update(payload)
            .eq('id', id)
            .select();

        if (error) throw error;

        if (!data || data.length === 0) {
            // Fetch current status to see if it allows update
            const { data: check } = await supabase.from('orders').select('status').eq('id', id).single();
            console.error("Update failed: 0 rows returned. Check RLS.", { id, payload, currentStatus: check?.status });
            throw new Error("Không thể cập nhật trạng thái. Bạn không có quyền chỉnh sửa đơn hàng này hoặc đơn hàng đang bị khóa.");
        }

        const result = data[0];

        if (error) throw error;

        if (payload.status) {
            // Nhật ký do trigger trg_audit_orders ghi — nó so sánh OLD/NEW nên
            // ghi được ĐỦ mọi trường đổi trong cùng lần lưu, không chỉ trạng thái.

            // AUTO-COMMISSION LOGIC
            // Rules:
            // 1. If moving forward (changing status), credit the User for completing the OLD status.
            // 2. EXCEPTION: specific production stages (XuLyFile, In, ThanhPham) require manual "Join", so do NOT auto-credit them.
            // 3. User must be logged in (we need session).

            const MANUAL_JOIN_STAGES = ['BinhFile', 'In', 'ThanhPham'];
            const oldStatus = currentOrder.status;

            // Only proceed if status actually changed and old status is not ignored
            if (oldStatus !== payload.status && !MANUAL_JOIN_STAGES.includes(oldStatus)) {
                // Get current user ID from session
                const { data: { session } } = await supabase.auth.getSession();
                const userId = session?.user?.id;

                if (userId) {
                    // Check if already joined to avoid duplicates (though insert handles conflict, we want to be clean)
                    const { data: existing } = await supabase
                        .from('order_process_participants')
                        .select('id')
                        .match({ order_id: id, user_id: userId, stage: oldStatus })
                        .maybeSingle();

                    if (!existing) {
                        // Auto-Join the OLD status as "Completed"
                        await supabase.from('order_process_participants').insert({
                            order_id: id,
                            user_id: userId,
                            stage: oldStatus,
                            started_at: new Date().toISOString(), // Mark as done now
                            action: 'Auto-Completed by Status Change'
                        });
                        // We don't log STAGE_JOIN for auto-actions to avoid clutter, or maybe we should?
                        // User said "dù không tính thưởng nhưng toàn bộ hành đồng đều phải được ghi lại".
                        // BUT this is an implicit system action. The explicit action "Update Status" is already logged.
                        // Adding "Joined Stage" log might be confusing if they didn't click it.
                        // Let's keep it silent in Audit Log, but physically present in DB for Commission.
                    }
                }
            }

        }

        return result;
    },

    // UPDATE Payment without triggering notifications (for debt management)
    // _orderCode: giữ lại cho tương thích với chỗ gọi, không còn dùng vì trigger tự tra mã đơn
    async updatePaymentSilent(orderId: string, paymentStatus: string, depositAmount: number, remainingAmount: number, _orderCode?: string) {
        const { error } = await supabase.rpc('update_payment_silent', {
            p_order_id: orderId,
            p_payment_status: paymentStatus,
            p_deposit_amount: depositAmount,
            p_remaining_amount: remainingAmount
        });
        if (error) throw error;

        // Nhật ký PAYMENT_UPDATE do trigger trg_audit_orders ghi. Trước đây RPC này
        // là đường đi "không để lại vết" nếu người dùng gọi thẳng — giờ thì không.
    },

    // UPDATE Status
    async updateStatus(id: string, status: OrderStatus) {
        // This calls updateOrder internally, so it will log there. 
        // But we want to ensure the specific intention is clear if needed.
        return this.updateOrder(id, { status });
    },

    // JOIN Stage
    async joinStage(orderId: string, stage: string, userId: string) {
        // Use UPSERT to ensure we update the timestamp if they rejoin
        // First, check if we need to clean up old entries (optional but safer)
        // Actually, upsert relies on a unique index. If no unique index, we might duplicate.
        // Let's explicitly DELETE then INSERT to be 100% sure we get a fresh timestamp and no dupes.

        // 1. Delete existing participation for this user & stage
        await supabase
            .from('order_process_participants')
            .delete()
            .match({ order_id: orderId, user_id: userId, stage: stage });

        // 2. Insert fresh
        const { data, error } = await supabase
            .from('order_process_participants')
            .insert({
                order_id: orderId,
                user_id: userId,
                stage: stage,
                started_at: new Date().toISOString(),
                action: 'Joined'
            })
            .select(`*, order:orders(order_code)`)
            .single();

        if (error) throw error;

        // Nhật ký STAGE_JOIN do trigger trg_audit_stage_participants ghi.

        return data;
    },

    // LEAVE Stage (Undo Join)
    async leaveStage(orderId: string, stage: string, userId: string) {
        const { error } = await supabase
            .from('order_process_participants')
            .delete()
            .match({ order_id: orderId, stage: stage, user_id: userId });

        if (error) throw error;

        // Nhật ký STAGE_LEAVE do trigger trg_audit_stage_participants ghi.
    },

    // FINANCE REPORTS
    async getDebtOrders() {
        const { data, error } = await supabase.rpc('get_debt_orders');
        if (error) throw error;
        return data; // Returns custom type from RPC
    },

    async getCollectionOrders() {
        const { data, error } = await supabase.rpc('get_collection_orders');
        if (error) throw error;
        return data;
    },

    // GET All Statuses for Counts (Lightweight)
    // Filtered by month/year to keep data manageable (no more 1000-row limit issue)
    async getAllOrderStatuses(filterMonth?: number, filterYear?: number) {
        let query = supabase
            .from('orders')
            .select('id, status, is_urgent, vat_amount, invoice_status, has_design, design_status, has_large_print, large_print_status, has_be_demi, be_demi_status, has_gia_cong_ngoai, outsource_status, has_ep_kim, ep_kim_status, rework_of_order_id, awaiting_customer_approval, sample_approved_at');

        // Apply month filter
        if (filterMonth && filterYear) {
            const startOfMonth = new Date(filterYear, filterMonth - 1, 1);
            const endOfMonth = new Date(filterYear, filterMonth, 0, 23, 59, 59);
            query = query.gte('created_at', startOfMonth.toISOString());
            query = query.lte('created_at', endOfMonth.toISOString());
        }

        const { data, error } = await query;
        if (error) throw error;
        return data as Partial<Order>[];
    },

    // GET đơn tháng LIỀN TRƯỚC còn chưa xong (cho số xanh trên tab).
    // Cùng bộ cột với getAllOrderStatuses để đổ qua chung buildTabCounts().
    // "Chưa xong" = status khác HoanThanh và khác Huy; đơn Đã giao hàng / Tạm ngưng
    // vẫn tính là tồn (đã chốt với người dùng).
    async getPrevMonthPendingStatuses(filterMonth: number, filterYear: number) {
        const { prevStart, prevEnd } = prevMonthRange(filterMonth, filterYear);

        const { data, error } = await supabase
            .from('orders')
            .select('id, status, is_urgent, vat_amount, invoice_status, has_design, design_status, has_large_print, large_print_status, has_be_demi, be_demi_status, has_gia_cong_ngoai, outsource_status, has_ep_kim, ep_kim_status, rework_of_order_id, awaiting_customer_approval, sample_approved_at')
            .gte('created_at', prevStart.toISOString())
            .lte('created_at', prevEnd.toISOString())
            .not('status', 'in', '("HoanThanh","Huy")');

        if (error) throw error;
        return data as Partial<Order>[];
    }
};
