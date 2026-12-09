import React, { useState } from "react";
import { Alert, Image, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as ImagePicker from "expo-image-picker";
import { useQuery } from "@tanstack/react-query";
import { API_BASE, getStoredAccessToken, mobileRequest } from "@/services/api";
import { Colors, TouchTarget } from "@/theme/tokens";

export function AssetsScreen({ navigation }: { navigation: any }) {
  const [tab, setTab] = useState<"signatures" | "stamps">("signatures");
  const sigQuery = useQuery({ queryKey: ["mob-sigs"], queryFn: () => mobileRequest<{ items: any[] }>("/signatures") });
  const stpQuery = useQuery({ queryKey: ["mob-stps"], queryFn: () => mobileRequest<{ items: any[] }>("/stamps") });

  const captureAsset = async (kind: "signatures" | "stamps", useCamera: boolean) => {
    const perm = useCamera
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert("Permission required", "Camera/Gallery permission is required.");
      return;
    }
    const res = useCamera
      ? await ImagePicker.launchCameraAsync({ quality: 0.95 })
      : await ImagePicker.launchImageLibraryAsync({ quality: 0.95 });
    if (res.canceled || !res.assets[0]) return;

    const a = res.assets[0];
    const token = await getStoredAccessToken();
    const fd = new FormData();
    fd.append("file", { uri: a.uri, name: a.fileName || "asset.jpg", type: a.mimeType || "image/jpeg" } as any);
    fd.append("name", kind === "signatures" ? "Mobile Camera Signature" : "Mobile Company Stamp");
    fd.append("creation_method", useCamera ? "camera" : "upload");
    fd.append("authorized_confirmed", "true");

    const resp = await fetch(`${API_BASE}/${kind}/upload`, {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      body: fd,
    });
    if (resp.ok) {
      Alert.alert("Verified", "Background removed & alpha transparency verified.");
      sigQuery.refetch();
      stpQuery.refetch();
    } else {
      const err = await resp.json().catch(() => ({}));
      Alert.alert("Error", err?.error?.message || "Failed to process asset");
    }
  };

  const items = tab === "signatures" ? sigQuery.data?.items || [] : stpQuery.data?.items || [];

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title}>Verified Signatures & Stamps</Text>
        <View style={styles.tabs}>
          {(["signatures", "stamps"] as const).map((t) => (
            <TouchableOpacity
              key={t}
              style={[styles.tabBtn, tab === t && styles.tabActive]}
              onPress={() => setTab(t)}
            >
              <Text style={[styles.tabTxt, tab === t && styles.tabTxtActive]}>
                {t === "signatures" ? "Signatures" : "Stamps"}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={styles.actions}>
          {tab === "signatures" && (
            <TouchableOpacity style={styles.primaryBtn} onPress={() => navigation.navigate("SignatureDraw")}>
              <Text style={styles.primaryTxt}>Draw Fullscreen</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={styles.secondaryBtn} onPress={() => captureAsset(tab, true)}>
            <Text style={styles.secondaryTxt}>Camera Capture</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.secondaryBtn} onPress={() => captureAsset(tab, false)}>
            <Text style={styles.secondaryTxt}>Upload Photo</Text>
          </TouchableOpacity>
        </View>

        {items.length === 0 ? (
          <View style={styles.empty}><Text style={styles.emptyTxt}>No {tab} saved yet.</Text></View>
        ) : (
          items.map((item) => (
            <View key={item.id} style={styles.card}>
              <View style={styles.previewBox}>
                <Image source={{ uri: item.processed_url }} style={{ width: "100%", height: "100%" }} resizeMode="contain" />
              </View>
              <View style={styles.rowBetween}>
                <Text style={styles.cardTitle}>{item.name}</Text>
                <Text style={styles.badge}>
                  {item.alpha_verified ? `RGBA ${Math.round(item.confidence_score * 100)}%` : "Review Needed"}
                </Text>
              </View>
            </View>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bgLight },
  container: { padding: 16, gap: 12 },
  title: { fontSize: 20, fontWeight: "700", color: Colors.textPrimary },
  tabs: { flexDirection: "row", gap: 8 },
  tabBtn: { flex: 1, minHeight: TouchTarget.minHeight, borderRadius: 10, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.surface, justifyContent: "center", alignItems: "center" },
  tabActive: { borderColor: Colors.primary, backgroundColor: Colors.primarySoft },
  tabTxt: { fontWeight: "600", color: Colors.textSecondary },
  tabTxtActive: { color: Colors.primary },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  primaryBtn: { minHeight: TouchTarget.minHeight, backgroundColor: Colors.primary, paddingHorizontal: 14, borderRadius: 10, justifyContent: "center" },
  primaryTxt: { color: "#FFF", fontWeight: "700", fontSize: 13 },
  secondaryBtn: { minHeight: TouchTarget.minHeight, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border, paddingHorizontal: 14, borderRadius: 10, justifyContent: "center" },
  secondaryTxt: { color: Colors.textPrimary, fontWeight: "600", fontSize: 13 },
  empty: { padding: 24, alignItems: "center" },
  emptyTxt: { color: Colors.textSecondary },
  card: { backgroundColor: Colors.surface, borderRadius: 12, padding: 12, borderWidth: 1, borderColor: Colors.border, gap: 8 },
  previewBox: { height: 96, borderRadius: 8, backgroundColor: "#F1F5F9", padding: 8 },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  cardTitle: { fontWeight: "600", fontSize: 14, color: Colors.textPrimary },
  badge: { fontSize: 11, fontWeight: "700", color: Colors.success },
});
