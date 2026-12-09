import React from "react";
import { NavigationContainer } from "@react-navigation/native";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { FileText, FolderOpen, Home, Stamp, User } from "lucide-react-native";

import { HomeScreen } from "@/screens/HomeScreen";
import { DocumentsScreen } from "@/screens/DocumentsScreen";
import { UploadScreen } from "@/screens/UploadScreen";
import { AssetsScreen } from "@/screens/AssetsScreen";
import { ProfileScreen } from "@/screens/ProfileScreen";
import { EditorScreen } from "@/screens/EditorScreen";
import { SignatureDrawScreen } from "@/screens/SignatureDrawScreen";
import { LoginScreen } from "@/screens/LoginScreen";
import { RegisterScreen } from "@/screens/RegisterScreen";
import { Colors } from "@/theme/tokens";

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();

function MainTabs({ onLoggedOut }: { onLoggedOut: () => void }) {
  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: Colors.primary,
        tabBarInactiveTintColor: Colors.textMuted,
        tabBarStyle: { height: 62, paddingBottom: 8, paddingTop: 6 },
      }}
    >
      <Tab.Screen
        name="Home"
        component={HomeScreen}
        options={{ tabBarIcon: ({ color, size }) => <Home color={color} size={size} /> }}
      />
      <Tab.Screen
        name="Documents"
        component={DocumentsScreen}
        options={{ tabBarIcon: ({ color, size }) => <FileText color={color} size={size} /> }}
      />
      <Tab.Screen
        name="Upload"
        component={UploadScreen}
        options={{ tabBarIcon: ({ color, size }) => <FolderOpen color={color} size={size} /> }}
      />
      <Tab.Screen
        name="Assets"
        component={AssetsScreen}
        options={{ tabBarIcon: ({ color, size }) => <Stamp color={color} size={size} /> }}
      />
      <Tab.Screen
        name="Profile"
        options={{ tabBarIcon: ({ color, size }) => <User color={color} size={size} /> }}
      >
        {() => <ProfileScreen onLoggedOut={onLoggedOut} />}
      </Tab.Screen>
    </Tab.Navigator>
  );
}

export function RootNavigator({
  authenticated,
  onAuthenticated,
  onLoggedOut,
}: {
  authenticated: boolean;
  onAuthenticated: () => void;
  onLoggedOut: () => void;
}) {
  return (
    <NavigationContainer>
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        {!authenticated ? (
          <>
            <Stack.Screen name="Login">
              {(props) => <LoginScreen {...props} onAuthenticated={onAuthenticated} />}
            </Stack.Screen>
            <Stack.Screen name="Register">
              {(props) => <RegisterScreen {...props} onAuthenticated={onAuthenticated} />}
            </Stack.Screen>
          </>
        ) : (
          <>
            <Stack.Screen name="MainTabs">
              {() => <MainTabs onLoggedOut={onLoggedOut} />}
            </Stack.Screen>
            <Stack.Screen name="Editor" component={EditorScreen} />
            <Stack.Screen name="SignatureDraw" component={SignatureDrawScreen} />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}
