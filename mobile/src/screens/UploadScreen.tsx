import React, { useState } from "react";
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { API_BASE, getStoredAccessToken } from "@/services/api";
import { Colors, TouchTarget } from "@/theme/tokens";

export function UploadScreen({ navigation }: { navigation: any }) {
  const [pdfPassword, setPdfPassword] = useState("");
  const [uploading, setUploading] = useState(false);

  const uploadMultipart = async (uri: string, name: string, mimeType: string) => {
    setUploading(true);
    try {
      const token = await getStoredAccessToken();
      const fd = new FormData();
      fd.append("files", { uri, name, type: mimeType } as any);
      if (pdfPassword) fd.append("pdf_password", pdfPassword);
      const resp = await fetch(`${API_BASE}/documents/upload`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        body: fd,
      });
      const parsed = await resp.json();
      if (!resp.ok) {
        throw new Error(parsed?.error?.message || "Upload failed");
      }
      const docId = parsed.documents?.[0]?.id;
      if (docId) {
        navigation.navigate("Editor", { documentId: docId });
      }
    } catch (err: any) {
      Alert.alert("Upload Error", err?.message || "Failed to upload document");
    } finally {
      setUploading(false);
    }
  };

  const pickFile = async () => {
    const res = await DocumentPicker.getDocumentAsync({
      type: ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "image/*"],
      copyToCacheDirectory: true,
    });
    if (!res.canceled && res.assets[0]) {
      const a = res.assets[0];
      await uploadMultipart(a.uri, a.name || "document.pdf", a.mimeType || "application/pdf");
    }
  };

  const pickGallery = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert("Permission required", "Allow photo library access to pick document images.");
      return;
    }
    const res = await ImagePicker.launchImageLibraryAsync({ quality: 0.92 });
    if (!res.canceled && res.assets[0]) {
      const a = res.assets[0];
      await uploadMultipart(a.uri, a.fileName || "scan.jpg", a.mimeType || "image/jpeg");
    }
  };

  const snapCamera = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert("Permission required", "Allow camera access to scan documents.");
      return;
    }
    const res = await ImagePicker.launchCameraAsync({ quality: 0.92 });
    if (!res.canceled && res.assets[0]) {
      const a = res.assets[0];
      await uploadMultipart(a.uri, "camera_doc.jpg", "image/jpeg");
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title}>Upload Document</Text>
        <Text style={styles.subtitle}>PDF, DOCX, JPG, PNG, WEBP, TIFF</Text>

        <TextInput
          style={styles.input}
          secureTextEntry
          placeholder="Optional password for encrypted PDFs"
          value={pdfPassword}
          onChangeText={setPdfPassword}
        />

        {uploading ? (
          <View style={styles.busyBox}>
            <ActivityIndicator size="large" color={Colors.primary} />
            <Text style={styles.busyText}>Validating, scanning, and preparing PDF...</Text>
          </View>
        ) : (
          <View style={styles.stack}>
            <TouchableOpacity style={styles.actionBtn} onPress={pickFile}>
              <Text style={styles.actionTitle}>Browse Files (PDF / DOCX / Image)</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.secondaryBtn} onPress={snapCamera}>
              <Text style={styles.secondaryText}>Scan with Camera</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.secondaryBtn} onPress={pickGallery}>
              <Text style={styles.secondaryText}>Pick from Photo Gallery</Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bgLight },
  container: { padding: 20, gap: 14 },
  title: { fontSize: 22, fontWeight: "700", color: Colors.textPrimary },
  subtitle: { fontSize: 13, color: Colors.textSecondary },
  input: { minHeight: TouchTarget.minHeight, borderWidth: 1, borderColor: Colors.border, borderRadius: 10, paddingHorizontal: 14, backgroundColor: Colors.surface },
  stack: { gap: 12, marginTop: 8 },
  actionBtn: { minHeight: 54, backgroundColor: Colors.primary, borderRadius: 14, justifyContent: "center", alignItems: "center", paddingHorizontal: 16 },
  actionTitle: { color: "#FFF", fontWeight: "700", fontSize: 15 },
  secondaryBtn: { minHeight: 52, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border, borderRadius: 14, justifyContent: "center", alignItems: "center", paddingHorizontal: 16 },
  secondaryText: { color: Colors.textPrimary, fontWeight: "600", fontSize: 15 },
  busyBox: { padding: 32, alignItems: "center", gap: 12 },
  busyText: { color: Colors.textSecondary, fontSize: 14 },
});
