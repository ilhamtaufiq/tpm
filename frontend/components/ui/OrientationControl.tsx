import React from 'react';
import { Pressable, View } from 'react-native';
import Smartphone from 'lucide-react-native/dist/esm/icons/smartphone.js';
import MonitorSmartphone from 'lucide-react-native/dist/esm/icons/monitor-smartphone.js';
import RotateCw from 'lucide-react-native/dist/esm/icons/rotate-cw.js';
import { Typography } from './Typography';
import { type OrientationLockMode, useUIStore } from '../../store/useUIStore';
import { useOrientationLock } from '../../hooks/useOrientationLock';
import { useResponsive } from '../../hooks/useResponsive';

const OPTIONS: { id: OrientationLockMode; label: string; hint: string }[] = [
    { id: 'auto', label: 'Otomatis', hint: 'Mode otomatis: orientasi mengikuti rotasi perangkat' },
    { id: 'portrait', label: 'Vertikal', hint: 'Mode vertikal: layar dikunci tegak' },
    { id: 'landscape', label: 'Horizontal', hint: 'Mode horizontal: layar dikunci mendatar' },
];

interface OrientationControlProps {
    compact?: boolean;
}

export const OrientationControl = ({ compact = false }: OrientationControlProps) => {
    const themeColors = useUIStore((s) => s.themeColors);
    const { orientationLock, setOrientationLock, cycleOrientation } = useOrientationLock();
    const { orientation, isLandscape } = useResponsive();

    if (compact) {
        return (
            <Pressable
                onPress={cycleOrientation}
                className="flex-row items-center bg-background rounded-2xl px-4 py-3 border border-transparent active:bg-background"
            >
                <View className="w-10 h-10 bg-indigo-50 rounded-xl items-center justify-center mr-3">
                    <RotateCw size={20} color="#6366F1" />
                </View>
                <View className="flex-1">
                    <Typography variant="body2" weight="bold" className="text-text">
                        Mode orientasi: {OPTIONS.find((o) => o.id === orientationLock)?.label}
                    </Typography>
                    <Typography variant="caption" className="text-textGray">
                        Orientasi saat ini {isLandscape ? 'horizontal' : 'vertikal'} • Ketuk untuk ganti mode
                    </Typography>
                </View>
            </Pressable>
        );
    }

    return (
        <View className="bg-surface p-5 rounded-[40px] border border-transparent shadow-sm">
            <View className="flex-row items-center mb-4">
                <View className="w-12 h-12 bg-indigo-50 rounded-[20px] items-center justify-center mr-4">
                    <MonitorSmartphone size={24} color="#6366F1" />
                </View>
                <View className="flex-1">
                    <Typography variant="body1" weight="bold" className="text-text mb-0.5">
                        Orientasi Layar
                    </Typography>
                    <Typography variant="caption" className="text-textGray">
                        Orientasi saat ini: {orientation === 'landscape' ? 'Horizontal' : 'Vertikal'}
                    </Typography>
                </View>
            </View>

            <View className="flex-row gap-2">
                {OPTIONS.map((option) => {
                    const active = orientationLock === option.id;
                    return (
                        <Pressable
                            key={option.id}
                            onPress={() => setOrientationLock(option.id)}
                            className={`flex-1 rounded-2xl px-3 py-3 border items-center ${
                                active ? 'bg-indigo-50 border-indigo-200' : 'bg-surface border-border'
                            }`}
                        >
                            <View style={option.id === 'landscape' ? { transform: [{ rotate: '90deg' }] } : undefined}>
                                <Smartphone size={18} color={active ? '#6366F1' : themeColors.textGray} />
                            </View>
                            <Typography
                                variant="caption"
                                weight={active ? 'bold' : 'medium'}
                                className={`mt-1.5 ${active ? 'text-indigo-600' : 'text-textGray'}`}
                            >
                                {option.label}
                            </Typography>
                        </Pressable>
                    );
                })}
            </View>

            <Typography variant="caption" className="text-textGray mt-3 text-center">
                {OPTIONS.find((o) => o.id === orientationLock)?.hint}
            </Typography>
        </View>
    );
};