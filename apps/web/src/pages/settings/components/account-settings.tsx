import { useState, useRef, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { observer, useService } from '@rabjs/react';
import { Camera } from 'lucide-react';
import type { OidcAccountResponse } from '@zen-send/dto';
import { AuthService } from '../../../services/auth.service';
import { UserService } from '../../../services/user.service';
import { ToastService } from '../../../components/toast/toast.service';
import { oidcErrorText } from '../../../lib/oidc-error-text';

function AccountSettingsInner() {
  const authService = useService(AuthService);
  const userService = useService(UserService);
  const toastService = useService(ToastService);
  const location = useLocation();
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const user = authService.user;
  const [nickname, setNickname] = useState(user?.nickname || user?.email?.split('@')[0] || '');
  const [isSavingNickname, setIsSavingNickname] = useState(false);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [oidcAccount, setOidcAccount] = useState<OidcAccountResponse | null>(null);
  const [oidcError, setOidcError] = useState<string | null>(null);
  const [isBindingOidc, setIsBindingOidc] = useState(false);

  useEffect(() => {
    userService.getProfile().catch(console.error);
    authService
      .getOidcAccount()
      .then((account) => setOidcAccount(account))
      .catch(() => setOidcAccount(null));
  }, [authService, userService]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const errorCode = params.get('oidc_error');
    const bound = params.get('oidc_bound');
    if (errorCode) {
      setOidcError(oidcErrorText(errorCode));
      navigate(location.pathname, { replace: true });
    } else if (bound === '1') {
      toastService.show('已绑定统一账号', 'success');
      authService
        .getOidcAccount()
        .then((account) => setOidcAccount(account))
        .catch(() => undefined);
      navigate(location.pathname, { replace: true });
    }
  }, [authService, location.pathname, location.search, navigate, toastService]);

  const handleBindOidc = async () => {
    setIsBindingOidc(true);
    setOidcError(null);
    try {
      const authorizeUrl = await authService.startOidcBind();
      window.location.assign(authorizeUrl);
    } catch (err) {
      setOidcError(err instanceof Error ? err.message : '暂时无法连接统一账号服务，请稍后再试');
      setIsBindingOidc(false);
    }
  };

  const handleSaveNickname = async () => {
    setIsSavingNickname(true);
    try {
      await userService.updateProfile({ nickname });
    } catch (err) {
      console.error('Failed to save nickname:', err);
    } finally {
      setIsSavingNickname(false);
    }
  };

  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      toastService.show('File size must be less than 10MB', 'warning');
      return;
    }
    setIsUploadingAvatar(true);
    try {
      await userService.uploadAvatar(file);
    } catch (err) {
      console.error('Failed to upload avatar:', err);
    } finally {
      setIsUploadingAvatar(false);
    }
  };

  const handleRemoveAvatar = async () => {
    try {
      await userService.updateProfile({ removeAvatar: true });
    } catch (err) {
      console.error('Failed to remove avatar:', err);
    }
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-6">
      {/* Avatar Section */}
      <div className="flex flex-col items-center mb-8">
        <div className="relative">
          {user?.avatarUrl ? (
            <img
              src={user.avatarUrl}
              alt="Avatar"
              className="w-24 h-24 rounded-full object-cover"
            />
          ) : (
            <div className="w-24 h-24 rounded-full bg-[var(--accent-soft)] flex items-center justify-center">
              <span className="text-4xl font-semibold text-[var(--accent)]">
                {user?.email?.charAt(0).toUpperCase() ?? '?'}
              </span>
            </div>
          )}
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={isUploadingAvatar}
            className="absolute bottom-0 right-0 w-8 h-8 rounded-full bg-[var(--accent)] text-white flex items-center justify-center hover:opacity-90 transition-opacity"
          >
            <Camera size={16} />
          </button>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={handleAvatarChange}
          className="hidden"
        />
        {user?.avatarUrl && (
          <button
            onClick={handleRemoveAvatar}
            className="mt-3 text-sm text-[var(--text-muted)] hover:text-[var(--text-secondary)] transition-colors"
          >
            Remove avatar
          </button>
        )}
        {isUploadingAvatar && (
          <span className="mt-2 text-sm text-[var(--text-muted)]">Uploading...</span>
        )}
      </div>

      {/* Nickname Section */}
      <div className="space-y-2">
        <label className="block text-sm font-medium text-[var(--text-secondary)]">昵称</label>
        <div className="flex gap-2">
          <input
            type="text"
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            placeholder={user?.email?.split('@')[0] || '输入昵称'}
            maxLength={50}
            className="flex-1 px-3 py-2 rounded-lg bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-subtle)] focus:outline-none focus:border-[var(--accent)] transition-colors"
          />
          <button
            onClick={handleSaveNickname}
            disabled={isSavingNickname}
            className="px-4 py-2 rounded-lg bg-[var(--accent)] text-white text-sm font-medium hover:opacity-90 transition-opacity disabled:opacity-50"
          >
            {isSavingNickname ? '保存中...' : '保存'}
          </button>
        </div>
      </div>

      {/* Email (read-only) */}
      <div className="mt-6 space-y-2">
        <label className="block text-sm font-medium text-[var(--text-secondary)]">邮箱</label>
        <div className="px-3 py-2 rounded-lg bg-[var(--bg-elevated)] text-[var(--text-muted)] text-sm">
          {user?.email ?? ''}
        </div>
        {oidcAccount?.emailSynthetic && (
          <p className="text-xs text-[var(--text-muted)]">
            统一账号没有提供邮箱，当前使用占位邮箱。
          </p>
        )}
      </div>

      {/* Unified Account Section */}
      {oidcAccount?.enabled && (
        <div className="mt-6 space-y-2">
          <label className="block text-sm font-medium text-[var(--text-secondary)]">统一账号</label>
          {oidcError && (
            <div className="p-3 rounded-lg bg-[var(--accent-soft)]" role="alert">
              <p className="text-xs text-[var(--accent)]">{oidcError}</p>
            </div>
          )}
          <div className="flex items-center justify-between px-3 py-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
            <span className="text-sm text-[var(--text-primary)]">
              {oidcAccount.linked ? '已绑定统一账号' : '未绑定统一账号'}
            </span>
            {!oidcAccount.linked && (
              <button
                type="button"
                onClick={handleBindOidc}
                disabled={isBindingOidc}
                className="px-3 py-1.5 rounded-lg bg-[var(--accent)] text-white text-xs font-medium hover:opacity-90 transition-opacity disabled:opacity-50"
              >
                {isBindingOidc ? '跳转中...' : '绑定统一账号'}
              </button>
            )}
          </div>
          {!oidcAccount.hasPassword && (
            <p className="text-xs text-[var(--text-muted)]">
              此账号通过统一账号创建，未设置本地密码。
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export default observer(AccountSettingsInner);
