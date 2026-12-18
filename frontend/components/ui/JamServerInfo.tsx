import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { format } from 'date-fns/format';
import { id as localeID } from 'date-fns/locale/id';
import { Typography } from './Typography';
import { serverNow } from '../../utils/format';

// Tanggal dan jam WIB menurut jam server. Tanpa detik agar header tenang;
// diperbarui berkala, cukup untuk pergantian menit.
export const JamServerInfo = () => {
    const [sekarang, setSekarang] = useState(() => serverNow());

    useEffect(() => {
        const timer = setInterval(() => setSekarang(serverNow()), 15000);
        return () => clearInterval(timer);
    }, []);

    return (
        <View className="flex-row items-center gap-2 mt-0.5">
            <Typography variant="caption" className="text-textGray" numberOfLines={1}>
                {format(sekarang, 'EEE, dd MMM yyyy', { locale: localeID })}
            </Typography>
            <Typography variant="caption" weight="bold" className="text-primary">
                {format(sekarang, 'HH:mm')} WIB
            </Typography>
        </View>
    );
};
