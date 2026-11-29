import { useEffect, useRef } from 'react';
import { supabase } from '../services/supabaseClient';

interface UseOrderSubscriptionProps {
    onNewOrder: () => void;
    userId?: string; // đăng ký kênh sau khi đăng nhập, đổi người thì đăng ký lại
}

export const useOrderSubscription = ({ onNewOrder, userId }: UseOrderSubscriptionProps) => {
    // Giữ callback trong ref: trước đây kênh bị gỡ và đăng ký lại mỗi lần vẽ lại
    const callbackRef = useRef(onNewOrder);
    callbackRef.current = onNewOrder;

    useEffect(() => {
        if (!supabase || !userId) return;

        const channel = supabase
            .channel('public:orders')
            .on(
                'postgres_changes',
                {
                    event: '*',
                    schema: 'public',
                    table: 'orders',
                },
                () => {
                    callbackRef.current();
                }
            )
            .subscribe();

        return () => {
            supabase.removeChannel(channel);
        };
    }, [userId]);
};
