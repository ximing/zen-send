import { useState, useEffect } from 'react';
import { StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useService, observer } from '@rabjs/react';
import { AuthService } from '../../src/services/auth.service';
import { ThemeService } from '../../src/services/theme.service';
import { HomeService } from '../../src/services/home.service';
import { showToast } from '../../src/components/toast';
import { useDrawer } from '../../src/components/drawer';
import Header from '../../src/components/header';
import FilterTabs from '../../src/components/filter-tabs';
import TransferList from '../../src/components/transfer-list';
import BottomToolbar from '../../src/components/bottom-toolbar';
import SelectedFiles from '../../src/components/selected-files';
import PreviewModal from '../../src/components/preview-modal';
import type { TransferSession } from '@zen-send/shared';

function HomeContentInner() {
  const router = useRouter();
  const authService = useService(AuthService);
  const themeService = useService(ThemeService);
  const homeService = useService(HomeService);
  const { openDrawer } = useDrawer();
  const [previewTransfer, setPreviewTransfer] = useState<TransferSession | null>(null);

  useEffect(() => {
    if (authService.isLoading || !authService.isAuthenticated) return;
    homeService.loadTransfers();
  }, [authService.isLoading, authService.isAuthenticated, authService.serverUrl, homeService]);

  const handleDownload = async (transfer: TransferSession) => {
    homeService.startDownload(transfer);
    router.push('/(main)/downloads');
  };

  const handleDelete = async (transfer: TransferSession) => {
    try {
      await homeService.deleteTransfer(transfer.id);
      showToast('Deleted');
    } catch {
      showToast('Failed to delete');
    }
  };

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: themeService.colors.bgPrimary }]}
      edges={['top', 'left', 'right', 'bottom']}
    >
      <Header onMenuPress={openDrawer} onSearchPress={() => router.push('/(main)/search')} />
      <SelectedFiles />
      <FilterTabs />
      <TransferList onItemPress={setPreviewTransfer} onDownload={(t) => handleDownload(t)} />
      <BottomToolbar />
      <PreviewModal
        transfer={previewTransfer}
        onClose={() => setPreviewTransfer(null)}
        onDownload={handleDownload}
        onDelete={handleDelete}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});

export default observer(HomeContentInner);
