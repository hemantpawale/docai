import React, { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { mobileRequest, saveTokens } from "@/services/api";
import { Colors, TouchTarget } from "@/theme/tokens";

export function LoginScreen({ navigation, onAuthenticated }: { navigation: any; onAuthenticated: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [totp, setTotp] = useState("");
  const [needs2FA, setNeeds2FA] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleLogin = async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await mobileRequest<{ access_token: string; refresh_token: string }>("/auth/login", {
        method: "POST",
        body: JSON.stringify({
          email,
          password,
          totp_code: needs2FA ? totp : undefined,
          device_name: `${Platform.OS} Mobile App`,
        }),
      });
      await saveTokens(res.access_token, res.refresh_token);
      onAuthenticated();
    } catch (err: any) {
      if (err?.code === "TWO_FACTOR_REQUIRED") {
        setNeeds2FA(true);
        setError("Enter your 6-digit 2FA authenticator code.");
      } else {
        setError(err?.message || "Login failed");
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.container}>
          <View style={styles.logoBox}><Text style={styles.logoText}>DS</Text></View>
          <Text style={styles.title}>DocSeal AI Mobile</Text>
          <Text style={styles.subtitle}>Sign in to manage documents, signatures, and stamps</Text>

          <Text style={styles.label}>Email</Text>
          <TextInput style={styles.input} autoCapitalize="none" keyboardType="email-address" value={email} onChangeText={setEmail} placeholder="you@company.com" />

          <Text style={styles.label}>Password</Text>
          <TextInput style={styles.input} secureTextEntry value={password} onChangeText={setPassword} placeholder="••••••••" />

          {needs2FA && (
            <>
              <Text style={styles.label}>2FA Code</Text>
              <TextInput style={styles.input} keyboardType="number-pad" value={totp} onChangeText={setTotp} placeholder="123456" />
            </>
          )}

          {error ? <Text style={styles.errorText}>{error}</Text> : null}

          <TouchableOpacity style={styles.primaryBtn} onPress={handleLogin} disabled={loading} accessibilityRole="button">
            <Text style={styles.primaryBtnText}>{loading ? "Signing in..." : "Sign In"}</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.linkBtn} onPress={() => navigation.navigate("Register")}>
            <Text style={styles.linkText}>New to DocSeal AI? Create Account</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bgLight },
  container: { flexGrow: 1, justifyContent: "center", padding: 24, gap: 10 },
  logoBox: { width: 52, height: 52, borderRadius: 14, backgroundColor: Colors.primary, alignItems: "center", justifyContent: "center", alignSelf: "center" },
  logoText: { color: "#FFF", fontWeight: "800", fontSize: 18 },
  title: { fontSize: 22, fontWeight: "700", color: Colors.textPrimary, textAlign: "center", marginTop: 8 },
  subtitle: { fontSize: 14, color: Colors.textSecondary, textAlign: "center", marginBottom: 12 },
  label: { fontSize: 13, fontWeight: "600", color: Colors.textPrimary },
  input: { minHeight: TouchTarget.minHeight, borderWidth: 1, borderColor: Colors.border, borderRadius: 10, paddingHorizontal: 14, backgroundColor: Colors.surface, fontSize: 15 },
  primaryBtn: { minHeight: TouchTarget.minHeight, backgroundColor: Colors.primary, borderRadius: 12, justifyContent: "center", alignItems: "center", marginTop: 10 },
  primaryBtnText: { color: "#FFFFFF", fontWeight: "700", fontSize: 15 },
  linkBtn: { minHeight: TouchTarget.minHeight, justifyContent: "center", alignItems: "center" },
  linkText: { color: Colors.primary, fontWeight: "600", fontSize: 14 },
  errorText: { color: Colors.error, fontSize: 13 },
});
