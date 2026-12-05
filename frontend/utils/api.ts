import axios, { AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import Constants from 'expo-constants';
import { useAuthStore } from '../store/useAuthStore';
import { useMonitorStore } from '../store/useMonitorStore';

// For physical devices, use your computer's IP address instead of localhost
const debuggerHost = Constants.expoConfig?.hostUri?.split(`:`)[0];

// Optional override saat build (Coolify / domain lain):
// set EXPO_PUBLIC_API_URL=https://domain-publik-anda (tanpa /api/v1)
const ENV_API_URL = process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/+$/, '');

const getBaseUrl = () => {
    if (ENV_API_URL) {
        return ENV_API_URL;
    }

    // Check if running in web browser
    if (typeof window !== 'undefined' && window.location && window.location.hostname) {
        const hostname = window.location.hostname;
        const protocol = window.location.protocol;

        if (hostname === 'localhost' || hostname === '127.0.0.1') {
            return `${protocol}//${hostname}:8000`;
        }

        // For local development with tpm.test pointing to Laragon
        if (hostname === 'tpm.test') {
            return 'http://tpm.test:8000';
        }

        // Web development lewat IP/LAN: arahkan ke host Metro + port backend.
        if (__DEV__ && debuggerHost) {
            return `http://${debuggerHost}:8000`;
        }

        // Web produksi: pakai origin yang sama. Nginx/reverse proxy (Coolify)
        // yang meneruskan /api, /uploads, dan WebSocket ke backend.
        return `${protocol}//${hostname}`;
    }

    // Default fallback (Standalone/Mobile)
    return 'https://tpm.cianjur.space';
};

export const FILE_URL = getBaseUrl();
export const BASE_URL = FILE_URL ? `${FILE_URL}/api/v1` : '/api/v1';

console.log('[TPM API] Environment:', __DEV__ ? 'Development' : 'Production');
console.log('[TPM API] Base URL:', BASE_URL);
console.log('[TPM API] Debugger Host:', debuggerHost || 'N/A (Production Build)');

const api = axios.create({
    baseURL: BASE_URL,
    timeout: 15000,
});

// Add a request interceptor to attach the token and log for monitoring
interface MonitoringConfig extends InternalAxiosRequestConfig {
    _monitorId?: string;
    _startTime?: number;
}

api.interceptors.request.use(
    (config: InternalAxiosRequestConfig) => {
        const monitoringConfig = config as MonitoringConfig;
        const token = useAuthStore.getState().token;

        if (token && monitoringConfig.headers) {
            monitoringConfig.headers.Authorization = `Bearer ${token}`;
        }

        // Idempotency: forward client_request_id from JSON body as headers
        const data = monitoringConfig.data;
        if (data && typeof data === 'object' && !Array.isArray(data) && data.client_request_id) {
            const crid = String(data.client_request_id);
            if (monitoringConfig.headers) {
                monitoringConfig.headers['X-Client-Request-Id'] = crid;
                monitoringConfig.headers['Idempotency-Key'] = crid;
            }
        }

        // Monitoring start
        monitoringConfig._startTime = Date.now();
        const id = Math.random().toString(36).substring(7);
        monitoringConfig._monitorId = id;

        useMonitorStore.getState().logRequest({
            id: id,
            method: monitoringConfig.method?.toUpperCase() || 'GET',
            url: monitoringConfig.url || '/',
            timestamp: Date.now(),
        });

        return config;
    },
    (error) => {
        return Promise.reject(error);
    }
);

// Add a response interceptor to handle token expiration and monitor performance
api.interceptors.response.use(
    (response: AxiosResponse) => {
        const config = response.config as MonitoringConfig;
        const duration = Date.now() - (config._startTime || Date.now());
        // Jangan JSON.stringify di sini — payload besar (laporan/list MB-an)
        // blokir JS thread 1s+ di Hermes Android dan memicu "Event loop tertunda".
        // blokir JS thread 1s+ dan memicu "Event loop tertunda".
        // Pakai content-length header; fallback 0.
        const rawLen = (response.headers as any)?.['content-length'];
        const delta = rawLen ? parseInt(String(rawLen), 10) || 0 : 0;
        
        if (config._monitorId) {
            useMonitorStore.getState().updateResponse(
                config._monitorId, 
                response.status, 
                duration, 
                delta
            );
        }
        
        return response;
    },
    (error) => {
        const config = error.config as MonitoringConfig | undefined;
        const duration = Date.now() - (config?._startTime || Date.now());
        const status = error.response?.status || 0;

        // Tanpa token = pra-login / sudah logout (mis. badai 401 startup).
        // Diam total: jangan update monitor, jangan logout ulang.
        if (status === 401 && !useAuthStore.getState().token) {
            return Promise.reject(error);
        }

        if (config?._monitorId) {
            useMonitorStore.getState().updateResponse(
                config._monitorId, 
                status, 
                duration, 
                0
            );
        }
        
        // Network-level failure (timeout, offline, connection refused) — no HTTP status.
        // updateResponse only logs LAG/ERROR for HTTP responses, so log explicitly here.
        if (status === 0 && config?._monitorId) {
            const url = config?.url || '/';
            const msg = error.code === 'ECONNABORTED'
                ? `Timeout setelah ${duration}ms`
                : (error.message || 'Network error');
            useMonitorStore.getState().logCustomError(
                `Network Error (${duration}ms)`,
                `${config?.method?.toUpperCase() || 'GET'} ${url} — ${msg}`,
                status
            );
        }

        if (status === 401) {
            const authState = useAuthStore.getState();
            // Tanpa token = pra-login / sudah logout (mis. badai 401 startup).
            // Diam: jangan logout ulang, jangan spam log monitor.
            if (!authState.token) {
                return Promise.reject(error);
            }
            if (authState.isImpersonating && authState.originalToken) {
                authState.stopImpersonation();
            } else {
                authState.logout();
            }
        }
        return Promise.reject(error);
    }
);

export default api;

