import React from "react";
import { Alert, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useQuery } from "@tanstack/react-query";
import { clearTokens, mobileRequest } from "@/services/api";
import { Colors, TouchTarget } from "@/theme/tokens";

export function ProfileScreen({ onLoggedOut }: { onLoggedOut: () => void }) {
  const { data } = useQuery({
    queryKey: ["mobile-me"],
    queryFn: () => mobileRequest<any>("/auth/me"),
  });

  const logout = async () => {
    try {
      await mobileRequest("/auth/logout", { method: "POST", body: JSON.stringify({}) });
    } catch {
      // ignore
    }
    await clearTokens();
    onLoggedOut();
  };

  const logoutAll = async () => {
    await mobileRequest("/auth/logout-all", { method: "POST" });
    await clearTokens();
    Alert.alert("Signed out", "Revoked all active device sessions.");
    onLoggedOut();
  };

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title}>Profile & Security</Text>
        <View style={styles.card}>
          <Text style={styles.name}>{data?.full_name || "Loading..."}</Text>
          <Text style={styles.email}>{data?.email || ""}</Text>
          <Text style={styles.meta}>Role: {data?.role || "individual"} · 2FA: {data?.two_factor_enabled ? "Enabled" : "Off"}</Text>
        </View>

        <TouchableOpacity style={styles.btn} onPress={logout}>
          <Text style={styles.btnTxt}>Sign Out (This Device)</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.btn, { borderColor: Colors.error }]} onPress={logoutAll}>
          <Text style={[styles.btnTxt, { color: Colors.error }]}>Logout From All Devices</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bgLight },
  container: { padding: 16, gap: 14 },
  title: { fontSize: 22, fontWeight: "700", color: Colors.textPrimary },
  card: { backgroundColor: Colors.surface, borderRadius: 12, padding: 16, borderWidth: 1, borderColor: Colors.border, gap: 4 },
  name: { fontSize: 17, fontWeight: "700", color: Colors.textPrimary },
  email: { fontSize: 14, color: Colors.textSecondary },
  meta: { fontSize: 12, color: Colors.textMuted, marginTop: 4 },
  btn: { minHeight: TouchTarget.minHeight, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border, borderRadius: 12, justifyContent: "center", alignItems: "center" },
  btnTxt: { fontSize: 14, fontWeight: "700", color: Colors.textPrimary },
});
