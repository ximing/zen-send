import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Animated, Modal, StyleSheet, TouchableOpacity, View } from 'react-native';
import { observer, useService } from '@rabjs/react';
import { ThemeService } from '../../services/theme.service';
import DrawerContent from './drawer-content';

const DRAWER_WIDTH = 280;

interface DrawerContextValue {
  openDrawer: () => void;
  closeDrawer: () => void;
}

const DrawerContext = createContext<DrawerContextValue>({
  openDrawer: () => {},
  closeDrawer: () => {},
});

export function useDrawer() {
  return useContext(DrawerContext);
}

interface DrawerProviderProps {
  children: ReactNode;
}

function DrawerProviderInner({ children }: DrawerProviderProps) {
  const themeService = useService(ThemeService);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [modalVisible, setModalVisible] = useState(false);
  const drawerTranslateX = useRef(new Animated.Value(-DRAWER_WIDTH)).current;
  const overlayOpacity = useRef(new Animated.Value(0)).current;

  const openDrawer = useCallback(() => {
    setModalVisible(true);
    setDrawerOpen(true);
  }, []);

  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
  }, []);

  useEffect(() => {
    if (drawerOpen) {
      Animated.parallel([
        Animated.timing(drawerTranslateX, {
          toValue: 0,
          duration: 240,
          useNativeDriver: true,
        }),
        Animated.timing(overlayOpacity, {
          toValue: 1,
          duration: 240,
          useNativeDriver: true,
        }),
      ]).start();
    } else if (modalVisible) {
      Animated.parallel([
        Animated.timing(drawerTranslateX, {
          toValue: -DRAWER_WIDTH,
          duration: 180,
          useNativeDriver: true,
        }),
        Animated.timing(overlayOpacity, {
          toValue: 0,
          duration: 180,
          useNativeDriver: true,
        }),
      ]).start(({ finished }) => {
        if (finished) {
          setModalVisible(false);
        }
      });
    }
  }, [drawerOpen, modalVisible, drawerTranslateX, overlayOpacity]);

  return (
    <DrawerContext.Provider value={{ openDrawer, closeDrawer }}>
      {children}
      <Modal visible={modalVisible} animationType="none" transparent onRequestClose={closeDrawer}>
        <View style={styles.modalOverlay}>
          <Animated.View style={[styles.overlayTouchable, { opacity: overlayOpacity }]}>
            <TouchableOpacity style={styles.fullOverlay} activeOpacity={1} onPress={closeDrawer} />
          </Animated.View>
          <Animated.View
            style={[
              styles.drawerContainer,
              {
                backgroundColor: themeService.colors.bgSurface,
                transform: [{ translateX: drawerTranslateX }],
              },
            ]}
          >
            <DrawerContent onClose={closeDrawer} />
          </Animated.View>
        </View>
      </Modal>
    </DrawerContext.Provider>
  );
}

export const DrawerProvider = observer(DrawerProviderInner);

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    flexDirection: 'row',
  },
  overlayTouchable: {
    ...StyleSheet.absoluteFillObject,
  },
  fullOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  drawerContainer: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: DRAWER_WIDTH,
  },
});
