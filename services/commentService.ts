import { supabase } from './supabaseClient';

export interface Comment {
    id: string;
    order_id: string;
    user_id: string;
    context_key: string;
    content: string;
    ai_summary?: string;
    created_at: string;
    user?: {
        full_name: string;
        email: string;
    };
    is_auto_generated?: boolean;
}

// GỘP TRUY VẤN GHI CHÚ
// Mỗi thẻ đơn gọi getComments vài lần (ghi chú, ghi chú trạng thái, từng công đoạn
// phụ), một trang 50 đơn thành hơn 100 truy vấn. Các lệnh gọi trong cùng một nhịp
// được gom lại thành truy vấn `order_id in (...)` rồi chia kết quả về đúng nơi gọi.
// Không lưu đệm: lần gọi sau vẫn đọc lại CSDL.
interface Waiter {
    orderId: string;
    contextKey: string;
    resolve: (comments: Comment[]) => void;
    reject: (error: unknown) => void;
}

const ORDERS_PER_QUERY = 50; // giữ URL ngắn

let queue: Waiter[] = [];

// Đọc HẾT ghi chú của các đơn: Supabase cắt ở 1.000 dòng/truy vấn mà không báo lỗi
async function fetchAllComments(orderIds: string[]): Promise<Comment[]> {
    const all: Comment[] = [];
    for (;;) {
        const { data, error, count } = await supabase
            .from('order_comments')
            .select(`
                *,
                user:profiles(full_name, email)
            `, { count: 'exact' })
            .in('order_id', orderIds)
            .order('created_at', { ascending: true })
            .order('id', { ascending: true })
            .range(all.length, all.length + 999);

        if (error) throw error;
        all.push(...((data || []) as Comment[]));
        if (!data?.length || all.length >= (count ?? 0)) return all;
    }
}

function flushQueue() {
    const waiting = queue;
    queue = [];
    const orderIds = [...new Set(waiting.map(w => w.orderId))];

    for (let i = 0; i < orderIds.length; i += ORDERS_PER_QUERY) {
        const ids = orderIds.slice(i, i + ORDERS_PER_QUERY);
        const idSet = new Set(ids);
        const waiters = waiting.filter(w => idSet.has(w.orderId));

        fetchAllComments(ids).then(
            rows => waiters.forEach(w =>
                w.resolve(rows.filter(r => r.order_id === w.orderId && r.context_key === w.contextKey))
            ),
            error => waiters.forEach(w => w.reject(error))
        );
    }
}

export const commentService = {
    getComments(orderId: string, contextKey: string): Promise<Comment[]> {
        return new Promise((resolve, reject) => {
            if (!queue.length) setTimeout(flushQueue, 0);
            queue.push({ orderId, contextKey, resolve, reject });
        });
    },

    async addComment(orderId: string, contextKey: string, content: string, aiSummary?: string, isAuto?: boolean) {
        const { data: userData } = await supabase.auth.getUser();
        if (!userData.user) throw new Error("Not logged in");

        const { data, error } = await supabase
            .from('order_comments')
            .insert({
                order_id: orderId,
                user_id: userData.user.id,
                context_key: contextKey,
                content: content,
                ai_summary: aiSummary,
                is_auto_generated: isAuto || false
            })
            .select()
            .single();

        if (error) throw error;
        return data;
    }
};
