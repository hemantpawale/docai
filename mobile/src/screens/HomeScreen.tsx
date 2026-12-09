import React from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useQuery } from "@tanstack/react-query";
import { mobileRequest } from "@/services/api";
import { Colors, TouchTarget } from "@/theme/tokens";

export function HomeScreen({ navigation }: { navigation: any }) {
  const { data, isFetching, refetch } = useQuery({
    queryKey: ["mobile-dashboard"],
    queryFn: () => mobileRequest<any>("/documents/dashboard"),
  });

  const stats = data?.stats || {
    total_documents: 0,
    signed_documents: 0,
    draft_documents: 0,
    pending_signature_requests: 0,
    saved_signatures: 0,
    saved_stamps: 0,
  };

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <ScrollView
        contentContainerStyle={styles.container}
        refreshControl={<RefreshControl refreshing={isFetching} onRefresh={refetch} />}
      >
        <Text style={styles.heading}>DocSeal AI</Text>
        <Text style={styles.sub}>Mobile signing, camera seals & verified transparency</Text>

        <View style={styles.grid}>
          {[
            ["Documents", stats.total_documents],
            ["Signed", stats.signed_documents],
            ["Drafts", stats.draft_documents],
            ["Signatures", stats.saved_signatures],
            ["Stamps", stats.saved_stamps],
            ["Requests", stats.pending_signature_requests],
          ].map(([label, val]) => (
            <View key={String(label)} style={styles.statCard}>
              <Text style={styles.statVal}>{String(val)}</Text>
              <Text style={styles.statLbl}>{String(label)}</Text>
            </View>
          ))}
        </View>

        <View style={styles.actionsRow}>
          <TouchableOpacity style={styles.primaryAction} onPress={() => navigation.navigate("Upload")}>
            <Text style={styles.primaryActionText}>Upload / Camera</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.secondaryAction} onPress={() => navigation.navigate("SignatureDraw")}>
            <Text style={styles.secondaryActionText}>Draw Signature</Text>
          </TouchableOpacity>
        </View>

        <Text style={styles.sectionTitle}>Recent Documents</Text>
        {(data?.recent_documents || []).length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyText}>No documents uploaded yet. Tap Upload to start.</Text>
          </View>
        ) : (
          (data?.recent_documents || []).map((doc: any) => (
            <TouchableOpacity
              key={doc.id}
              style={styles.docRow}
              onPress={() => navigation.navigate("Editor", { documentId: doc.id })}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.docTitle} numberOfLines={1}>{doc.title}</Text>
                <Text style={styles.docMeta}>{doc.page_count} page(s) · {doc.status}</Text>
              </View>
              <Text style={styles.openTxt}>Edit →</Text>
            </TouchableOpacity>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bgLight },
  container: { padding: 16, gap: 14 },
  heading: { fontSize: 22, fontWeight: "800", color: Colors.textPrimary },
  sub: { fontSize: 13, color: Colors.textSecondary },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  statCard: { width: "48%", backgroundColor: Colors.surface, borderRadius: 12, padding: 14, borderWidth: 1, borderColor: Colors.border },
  statVal: { fontSize: 20, fontWeight: "800", color: Colors.primary },
  statLbl: { fontSize: 12, color: Colors.textSecondary, marginTop: 2 },
  actionsRow: { flexDirection: "row", gap: 10 },
  primaryAction: { flex: 1, minHeight: TouchTarget.minHeight, backgroundColor: Colors.primary, borderRadius: 12, justifyContent: "center", alignItems: "center", paddingHorizontal: 10 },
  primaryActionText: { color: "#FFF", fontWeight: "700", fontSize: 14 },
  secondaryAction: { flex: 1, minHeight: TouchTarget.minHeight, backgroundColor: Colors.surface, borderRadius: 12, borderWidth: 1, borderColor: Colors.border, justifyContent: "center", alignItems: "center", paddingHorizontal: 10 },
  secondaryActionText: { color: Colors.textPrimary, fontWeight: "600", fontSize: 14 },
  sectionTitle: { fontSize: 16, fontWeight: "700", color: Colors.textPrimary, marginTop: 4 },
  emptyBox: { padding: 20, borderRadius: 12, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border },
  emptyText: { fontSize: 13, color: Colors.textSecondary, textAlign: "center" },
  docRow: { minHeight: TouchTarget.minHeight, flexDirection: "row", alignItems: "center", backgroundColor: Colors.surface, borderRadius: 12, padding: 14, borderWidth: 1, borderColor: Colors.border },
  docTitle: { fontSize: 14, fontWeight: "600", color: Colors.textPrimary },
  docMeta: { fontSize: 12, color: Colors.textMuted, marginTop: 2 },
  openTxt: { color: Colors.primary, fontWeight: "700", fontSize: 13 },
});
