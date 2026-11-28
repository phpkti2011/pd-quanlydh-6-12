import { REWORK_TAB, SAMPLE_WAITING_TAB, SAMPLE_APPROVED_TAB } from '../constants';

// Nút con của từng tab và bộ lọc phía máy chủ tương ứng.
//
// Danh sách đơn được chia trang ở máy chủ, nên MỌI điều kiện của tab / nút con phải
// nằm trong truy vấn. Chỉ lọc ở trình duyệt thì đơn khớp nằm rải ở các trang sau
// (từng xảy ra: nút "Gấp" ghi 1 đơn nhưng phải sang trang 13 mới thấy).
// Thêm tab hay nút con mới: thêm điều kiện ở orderService.getOrders / file này.

const TASK_STATUS_COLUMN: Record<string, string> = {
    'Thiết Kế': 'design_status',
    'In Khổ Lớn': 'large_print_status',
    'Bế Demi': 'be_demi_status',
    'Gia công ngoài': 'outsource_status',
    'Ép Kim': 'ep_kim_status',
};

// Nút con đầu tiên là nút được chọn sẵn khi mở tab.
export function getSubTabs(tab: string): string[] {
    if (tab === 'Xuất hóa đơn') return ['Chưa xuất', 'Đã xuất'];
    if (tab === 'In') return ['Tất cả', SAMPLE_WAITING_TAB, SAMPLE_APPROVED_TAB];
    if (tab === REWORK_TAB) return ['Chưa xong', 'Đã xong'];
    if (TASK_STATUS_COLUMN[tab.normalize('NFC')]) return ['Chưa hoàn thành', 'Đã hoàn thành'];
    return [];
}

// Công đoạn phụ coi là xong: đánh dấu Completed, hoặc cả đơn đã giao / hoàn thành.
// Nhánh công đoạn trong applySubTabFilter phải khớp công thức này.
export const isTaskDone = (taskStatus: string | undefined, orderStatus: string) =>
    taskStatus === 'Completed' || orderStatus === 'HoanThanh' || orderStatus === 'DaGiaoHang';

// Thêm điều kiện của nút con vào truy vấn Supabase. Điều kiện của tab chính
// (has_design, status = 'In', ...) đã được orderService.getOrders thêm trước đó.
// Nhiều .or() trong một truy vấn được PostgREST nối với nhau bằng AND.
export function applySubTabFilter(query: any, tab: string, subTab?: string): any {
    if (!subTab) return query;

    if (tab === 'Xuất hóa đơn') {
        if (subTab === 'Đã xuất') return query.eq('invoice_status', 'Issued');
        if (subTab === 'Chưa xuất') return query.or('invoice_status.is.null,invoice_status.neq.Issued');
        return query;
    }

    // Công thức gốc: utils/sampleApproval.ts (status = 'In' đã lọc ở tab chính)
    if (tab === 'In') {
        if (subTab === SAMPLE_WAITING_TAB) return query.eq('awaiting_customer_approval', true);
        if (subTab === SAMPLE_APPROVED_TAB) {
            return query.eq('awaiting_customer_approval', false).not('sample_approved_at', 'is', null);
        }
        return query;
    }

    if (tab === REWORK_TAB) {
        if (subTab === 'Đã xong') return query.in('status', ['HoanThanh', 'Huy']);
        if (subTab === 'Chưa xong') return query.not('status', 'in', '("HoanThanh","Huy")');
        return query;
    }

    const column = TASK_STATUS_COLUMN[tab.normalize('NFC')];
    if (!column) return query;
    if (subTab === 'Đã hoàn thành') {
        return query.or(`${column}.eq.Completed,status.in.(HoanThanh,DaGiaoHang)`);
    }
    if (subTab === 'Chưa hoàn thành') {
        return query
            .not('status', 'in', '("HoanThanh","DaGiaoHang")')
            .or(`${column}.is.null,${column}.neq.Completed`);
    }
    return query;
}
