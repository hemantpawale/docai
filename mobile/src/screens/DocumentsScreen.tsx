import React, { useState } from "react";
import { FlatList, RefreshControl, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useQuery } from "@tanstack/react-query";
import { mobileRequest } from "@/services/api";
import { Colors, TouchTarget } from "@/theme/tokens";

export function DocumentsScreen({ navigation }: { navigation: any }) {
  const [search, setSearch] = useState("");
  const { data, isFetching, refetch } = useQuery({
    queryKey: ["mobile-documents", search],
    queryFn: () => mobileRequest<{ items: any[] }>(`/documents${search.trim() ? `?search=${encodeURIComponent(search.trim())}` : ""}`),
  });

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.header}>
        <Text style={styles.title}>Documents</Text>
        <TextInput
          style={styles.search}
          placeholder="Search documents..."
          value={search}
          onChangeText={setSearch}
        />
      </View>

      <FlatList
        data={data?.items || []}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ padding: 16, gap: 10 }}
        refreshControl={<RefreshControl refreshing={isFetching} onRefresh={refetch} />}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={styles.emptyText}>No documents found. Tap Upload to add one.</Text>
          </View>
        }
        renderItem={({ item }) => (
          <TouchableOpacity
            style={styles.card}
            onPress={() => navigation.navigate("Editor", { documentId: item.id })}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.docTitle} numberOfLines={1}>{item.title}</Text>
              <Text style={styles.docMeta}>{item.page_count} page(s) · {item.status}</Text>
            </View>
            <View style={styles.badge}>
              <Text style={styles.badgeText}>Open</Text>
            </View>
          </TouchableOpacity>
        )}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bgLight },
  header: { padding: 16, paddingBottom: 8, gap: 10 },
  title: { fontSize: 20, fontWeight: "700", color: Colors.textPrimary },
  search: { minHeight: TouchTarget.minHeight, borderRadius: 10, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.surface, paddingHorizontal: 12, fontSize: 14 },
  card: { minHeight: TouchTarget.minHeight, flexDirection: "row", alignItems: "center", backgroundColor: Colors.surface, borderRadius: 12, padding: 14, borderWidth: 1, borderColor: Colors.border },
  docTitle: { fontSize: 15, fontWeight: "600", color: Colors.textPrimary },
  docMeta: { fontSize: 12, color: Colors.textMuted, marginTop: 2 },
  badge: { backgroundColor: Colors.primarySoft, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8 },
  badgeText: { color: Colors.primary, fontWeight: "700", fontSize: 12 },
  empty: { padding: 24, alignItems: "center" },
  emptyText: { color: Colors.textSecondary, fontSize: 14 },
});
