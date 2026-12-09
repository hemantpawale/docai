import React, { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { mobileRequest, saveTokens } from "@/services/api";
import { Colors, TouchTarget } from "@/theme/tokens";

export function RegisterScreen({ navigation, onAuthenticated }: { navigation: any; onAuthenticated: () => void }) {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await mobileRequest<{ access_token: string; refresh_token: string }>("/auth/register", {
        method: "POST",
        body: JSON.stringify({ full_name: fullName, email, password, account_type: "individual" }),
      });
      await saveTokens(res.access_token, res.refresh_token);
      onAuthenticated();
    } catch (err: any) {
      setError(err?.message || "Registration failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.container}>
          <Text style={styles.title}>Create Account</Text>
          <Text style={styles.label}>Full Name</Text>
          <TextInput style={styles.input} value={fullName} onChangeText={setFullName} placeholder="Aarav Kulkarni" />
          <Text style={styles.label}>Email</Text>
          <TextInput style={styles.input} autoCapitalize="none" keyboardType="email-address" value={email} onChangeText={setEmail} placeholder="aarav@example.com" />
          <Text style={styles.label}>Password (8+ chars)</Text>
          <TextInput style={styles.input} secureTextEntry value={password} onChangeText={setPassword} placeholder="••••••••" />
          {error ? <Text style={styles.errorText}>{error}</Text> : null}
          <TouchableOpacity style={styles.primaryBtn} onPress={submit} disabled={loading}>
            <Text style={styles.primaryBtnText}>{loading ? "Creating..." : "Create Account"}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.linkBtn} onPress={() => navigation.goBack()}>
            <Text style={styles.linkText}>Already have an account? Sign In</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bgLight },
  container: { flexGrow: 1, justifyContent: "center", padding: 24, gap: 10 },
  title: { fontSize: 22, fontWeight: "700", color: Colors.textPrimary, marginBottom: 8 },
  label: { fontSize: 13, fontWeight: "600", color: Colors.textPrimary },
  input: { minHeight: TouchTarget.minHeight, borderWidth: 1, borderColor: Colors.border, borderRadius: 10, paddingHorizontal: 14, backgroundColor: Colors.surface, fontSize: 15 },
  primaryBtn: { minHeight: TouchTarget.minHeight, backgroundColor: Colors.primary, borderRadius: 12, justifyContent: "center", alignItems: "center", marginTop: 10 },
  primaryBtnText: { color: "#FFFFFF", fontWeight: "700", fontSize: 15 },
  linkBtn: { minHeight: TouchTarget.minHeight, justifyContent: "center", alignItems: "center" },
  linkText: { color: Colors.primary, fontWeight: "600", fontSize: 14 },
  errorText: { color: Colors.error, fontSize: 13 },
});
