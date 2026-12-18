import React, { useState } from 'react';
import { View, Text, TextInput, TextInputProps } from 'react-native';
import { cn } from './Card';
import { usePlaceholderColor } from '../../utils/themeStyles';

interface InputProps extends TextInputProps {
    label?: string;
    error?: string;
    containerClassName?: string;
    innerContainerClassName?: string;
    startIcon?: React.ReactNode;
    endIcon?: React.ReactNode;
}

export const Input = ({ label, error, containerClassName, innerContainerClassName, className, startIcon, endIcon, ...props }: InputProps) => {
    const [isFocused, setIsFocused] = useState(false);
    const placeholder = usePlaceholderColor();

    return (
        <View className={cn('mb-4 w-full', containerClassName)}>
            {label && <Text className="text-text text-sm mb-1.5 font-semibold">{label}</Text>}
            <View
                className={cn(
                    'bg-background rounded-xl px-4 border-2 border-transparent flex-row items-center min-h-[52px]',
                    isFocused && 'border-primary',
                    error && 'border-secondary',
                    innerContainerClassName
                )}
            >
                {startIcon && <View className="mr-2">{startIcon}</View>}
                <TextInput
                    accessibilityLabel={props.accessibilityLabel ?? label}
                    className={cn('text-text text-base flex-1 min-w-0 py-3', className)}
                    onFocus={() => setIsFocused(true)}
                    onBlur={() => setIsFocused(false)}
                    placeholderTextColor={placeholder}
                    style={[{ outlineStyle: 'none' } as any, props.style]}
                    {...props}
                />
                {endIcon && <View className="ml-2">{endIcon}</View>}
            </View>
            {error && <Text className="text-secondary text-xs mt-1.5 font-medium">{error}</Text>}
        </View>
    );
};
