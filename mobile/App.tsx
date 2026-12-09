import React, { useEffect, useState } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StatusBar } from "expo-status-bar";
import { getStoredAccessToken } from "@/services/api";
import { RootNavigator } from "@/navigation/RootNavigator";

const queryClient = new QueryClient();

export default function App() {
  const [authenticated, setAuthenticated] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    getStoredAccessToken()
      .then((tok) => setAuthenticated(Boolean(tok)))
      .finally(() => setReady(true));
  }, []);

  if (!ready) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <StatusBar style="dark" />
          <RootNavigator
            authenticated={authenticated}
            onAuthenticated={() => setAuthenticated(true)}
            onLoggedOut={() => setAuthenticated(false)}
          />
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
