import { View, Pressable as RNPressable, Platform, ScrollView } from 'react-native';
import { Typography } from './Typography';
import { cn } from './Card';
import { useUIStore } from '../../store/useUIStore';

interface TabItem {
    label: string;
    value: string;
    icon?: any;
    count?: number;
    badge?: number | string;
}

interface TabsProps {
    items: TabItem[];
    value: string;
    onChange: (value: string) => void;
    className?: string;
    variant?: 'pill' | 'segmented';
    scrollable?: boolean;
}

/**
 * Premium Tabs component following the Stitch UI design system.
 * Uses bento-style rounded corners and subtle glassmorphic touches.
 */
export const Tabs = ({
    items,
    value,
    onChange,
    className,
    variant = 'segmented',
    scrollable = false,
}: TabsProps) => {
    const themeColors = useUIStore((s) => s.themeColors);
    const Container = scrollable ? ScrollView : View;
    const containerProps = scrollable ? { 
        horizontal: true, 
        showsHorizontalScrollIndicator: false, 
        contentContainerStyle: { paddingRight: 24 } 
    } : {};

    return (
        <Container
            {...containerProps}
            className={cn(
                "flex-row items-center",
                variant === 'segmented' ? "bg-background p-1.5 rounded-[24px] border border-transparent" : "gap-x-2",
                className
            )}
        >
            {items.map((item) => {
                const isActive = item.value === value;
                const Icon = item.icon;

                return (
                    <RNPressable
                        key={item.value}
                        accessibilityRole="tab"
                        accessibilityLabel={item.label}
                        accessibilityState={{ selected: isActive }}
                        onPress={() => onChange(item.value)}
                        style={({ pressed }) => ({
                            opacity: pressed ? 0.7 : 1,
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'center',
                            borderRadius: 20,
                        })}
                        className={cn(
                            "py-2.5 min-h-[44px]",
                            variant === 'segmented' ? "flex-1 px-2" : "px-5",
                            isActive && variant === 'segmented' ? "bg-surface shadow-sm border border-transparent" : "",
                            isActive && variant === 'pill' ? "bg-primary border border-primary" : "",
                            !isActive && variant === 'pill' ? "bg-surface border border-transparent" : "",
                            scrollable ? "flex-none" : ""
                        )}
                    >
                        {Icon && (
                            <View className={cn("mr-2", isActive ? "opacity-100" : "opacity-40")}>
                                <Icon
                                    size={16}
                                    color={isActive ? (variant === 'pill' ? "white" : themeColors.primary) : themeColors.textGray}
                                    strokeWidth={isActive ? 2.5 : 2}
                                />
                            </View>
                        )}
                        <Typography
                            variant="caption"
                            weight={isActive ? "bold" : "medium"}
                            className={cn(
                                "tracking-tight text-xs",
                                isActive ? (variant === 'pill' ? "text-white" : "text-primary") : "text-textGray"
                            )}
                        >
                            {item.label}
                        </Typography>
                        {(item.count !== undefined || item.badge !== undefined) && (
                            <View className={cn(
                                "ml-1.5 px-1.5 min-w-[20px] h-5 rounded-full items-center justify-center",
                                isActive ? (variant === 'pill' ? "bg-white/25" : "bg-primary/20") : "bg-background"
                            )}>
                                <Typography className={cn(
                                    "text-xs font-bold",
                                    isActive ? (variant === 'pill' ? "text-white" : "text-primary") : "text-textGray"
                                )}>
                                    {item.count ?? item.badge}
                                </Typography>
                            </View>
                        )}
                    </RNPressable>
                );
            })}
        </Container>
    );
};
