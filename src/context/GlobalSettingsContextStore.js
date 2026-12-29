import { createContext, useContext } from 'react';
export const GlobalSettingsContext = createContext({});

export function useGlobalSettings() {
    return useContext(GlobalSettingsContext);
}
