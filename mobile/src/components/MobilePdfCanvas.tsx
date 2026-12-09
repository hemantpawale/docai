import React, { useMemo, useState } from "react";
import { Image, StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import {
  applyTouchDeltaToElement,
  applyTouchResizeToElement,
  normToCanvasRect,
  type MobileElement,
} from "@/services/coordinates";
import { Colors } from "@/theme/tokens";

interface Props {
  pageImageUrl: string;
  pageWidthPt: number;
  pageHeightPt: number;
  viewportWidth: number;
  elements: MobileElement[];
  assetUrlMap: Record<string, string>;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onChangeElement: (id: string, patch: Partial<MobileElement>) => void;
}

/**
 * Interactive native mobile PDF canvas:
 * - Pinch-to-zoom and Two-finger Pan (minPointers=2) NEVER conflict with single-finger signature dragging!
 * - Single-finger element drag + bottom-right touch resize handle + rotation gesture.
 */
export function MobilePdfCanvas({
  pageImageUrl,
  pageWidthPt,
  pageHeightPt,
  viewportWidth,
  elements,
  assetUrlMap,
  selectedId,
  onSelect,
  onChangeElement,
}: Props) {
  const canvasW = Math.max(280, viewportWidth - 24);
  const canvasH = Math.round(canvasW * (pageHeightPt / Math.max(1, pageWidthPt)));

  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedTx = useSharedValue(0);
  const savedTy = useSharedValue(0);
  const [jsZoom, setJsZoom] = useState(1);

  const pinchGesture = Gesture.Pinch()
    .onUpdate((e) => {
      scale.value = Math.max(1, Math.min(3.2, savedScale.value * e.scale));
    })
    .onEnd(() => {
      savedScale.value = scale.value;
      runOnJS(setJsZoom)(scale.value);
    });

  // Require 2 fingers to pan the document page so 1-finger element drags remain crisp & conflict-free
  const twoFingerPan = Gesture.Pan()
    .minPointers(2)
    .onUpdate((e) => {
      translateX.value = savedTx.value + e.translationX;
      translateY.value = savedTy.value + e.translationY;
    })
    .onEnd(() => {
      savedTx.value = translateX.value;
      savedTy.value = translateY.value;
    });

  const canvasGesture = Gesture.Simultaneous(pinchGesture, twoFingerPan);

  const animatedCanvasStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value },
    ],
  }));

  const sortedElements = useMemo(
    () => [...elements].sort((a, b) => a.layer_order - b.layer_order),
    [elements]
  );

  return (
    <GestureDetector gesture={canvasGesture}>
      <Animated.View style={[styles.pageFrame, { width: canvasW, height: canvasH }, animatedCanvasStyle]}>
        <Image source={{ uri: pageImageUrl }} style={{ width: canvasW, height: canvasH }} resizeMode="stretch" />

        {sortedElements.map((el) => {
          const rect = normToCanvasRect(el, canvasW, canvasH);
          const isSelected = el.id === selectedId;
          const imgUri = el.asset_id ? assetUrlMap[el.asset_id] : undefined;

          const dragGesture = Gesture.Pan()
            .maxPointers(1)
            .onStart(() => {
              runOnJS(onSelect)(el.id);
            })
            .onUpdate((e) => {
              if (el.locked) return;
              const nextPos = applyTouchDeltaToElement(el, e.translationX, e.translationY, canvasW, canvasH, jsZoom);
              runOnJS(onChangeElement)(el.id, nextPos);
            });

          const resizeGesture = Gesture.Pan()
            .maxPointers(1)
            .onUpdate((e) => {
              if (el.locked) return;
              const nextSize = applyTouchResizeToElement(el, e.translationX, e.translationY, canvasW, canvasH, jsZoom);
              runOnJS(onChangeElement)(el.id, nextSize);
            });

          const rotateGesture = Gesture.Rotation().onUpdate((e) => {
            if (el.locked) return;
            const deg = ((el.rotation_deg + (e.rotation * 180) / Math.PI) % 360 + 360) % 360;
            runOnJS(onChangeElement)(el.id, { rotation_deg: Math.round(deg) });
          });

          return (
            <GestureDetector key={el.id} gesture={Gesture.Simultaneous(dragGesture, rotateGesture)}>
              <View
                style={[
                  styles.elementBox,
                  {
                    left: rect.left,
                    top: rect.top,
                    width: rect.width,
                    height: rect.height,
                    opacity: el.opacity,
                    transform: [{ rotate: `${el.rotation_deg}deg` }],
                    borderColor: isSelected ? Colors.primary : "transparent",
                    borderWidth: isSelected ? 2 : 0,
                  },
                ]}
              >
                {imgUri ? (
                  <Image source={{ uri: imgUri }} style={styles.fillImage} resizeMode="stretch" />
                ) : (
                  <Text style={styles.textElement}>{String(el.payload?.text || el.element_type)}</Text>
                )}

                {isSelected && !el.locked && (
                  <GestureDetector gesture={resizeGesture}>
                    <View style={styles.resizeHandle} accessibilityLabel="Resize handle" />
                  </GestureDetector>
                )}
              </View>
            </GestureDetector>
          );
        })}
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  pageFrame: {
    backgroundColor: "#FFFFFF",
    shadowColor: "#000",
    shadowOpacity: 0.14,
    shadowRadius: 8,
    elevation: 4,
    position: "relative",
    overflow: "visible",
  },
  elementBox: {
    position: "absolute",
    justifyContent: "center",
    alignItems: "center",
  },
  fillImage: {
    width: "100%",
    height: "100%",
  },
  textElement: {
    fontSize: 12,
    fontWeight: "600",
    color: Colors.textPrimary,
  },
  resizeHandle: {
    position: "absolute",
    right: -12,
    bottom: -12,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: Colors.primary,
    borderWidth: 2,
    borderColor: "#FFFFFF",
  },
});
