'use client';

import React, { useEffect } from 'react';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { InputDialog } from '../ui/InputDialog';
import { AccountDetailModal } from '../accounts/AccountDetailModal';
import { SmartExportDialog } from '../accounts/SmartExportDialog';
import { AddAccountModal } from '../accounts/AddAccountModal';
import { LiveCheckerModal } from '../accounts/LiveCheckerModal';

interface AppModalsProps {
  confirmDialog: any;
  onCloseConfirm: () => void;
  inputDialog: any;
  onCloseInput: () => void;
  selectedAccountDetail: any;
  onCloseAccountDetail: () => void;
  onCopyText: (text: string, label: string) => void;
  isSmartExportOpen: boolean;
  onCloseSmartExport: () => void;
  isAddAccountOpen: boolean;
  onCloseAddAccount: () => void;
  isLiveCheckerOpen: boolean;
  onCloseLiveChecker: () => void;
  selectedUsernames: string[];
  onDataChanged: () => void;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const AppModals: React.FC<AppModalsProps> = ({
  confirmDialog,
  onCloseConfirm,
  inputDialog,
  onCloseInput,
  selectedAccountDetail,
  onCloseAccountDetail,
  onCopyText,
  isSmartExportOpen,
  onCloseSmartExport,
  isAddAccountOpen,
  onCloseAddAccount,
  isLiveCheckerOpen,
  onCloseLiveChecker,
  selectedUsernames,
  onDataChanged,
  showToast,
}) => {
  // Human UX: Pressing ESC immediately closes whichever top-most modal is open
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (confirmDialog?.isOpen) return onCloseConfirm();
      if (inputDialog?.isOpen) return onCloseInput();
      if (selectedAccountDetail) return onCloseAccountDetail();
      if (isSmartExportOpen) return onCloseSmartExport();
      if (isAddAccountOpen) return onCloseAddAccount();
      if (isLiveCheckerOpen) return onCloseLiveChecker();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    confirmDialog?.isOpen,
    inputDialog?.isOpen,
    selectedAccountDetail,
    isSmartExportOpen,
    isAddAccountOpen,
    isLiveCheckerOpen,
  ]);

  return (
  <>
    <ConfirmDialog {...confirmDialog} onClose={onCloseConfirm} />
    <InputDialog {...inputDialog} onClose={onCloseInput} />
    <AccountDetailModal
      account={selectedAccountDetail}
      isOpen={!!selectedAccountDetail}
      onClose={onCloseAccountDetail}
      onCopyText={onCopyText}
    />
    <SmartExportDialog
      isOpen={isSmartExportOpen}
      onClose={onCloseSmartExport}
      onExportSuccess={(count, soldTo) => {
        showToast(`Đã xuất thành công ${count} tài khoản cho ${soldTo}!`, 'success');
        onDataChanged();
      }}
      showToast={showToast}
    />
    <AddAccountModal
      isOpen={isAddAccountOpen}
      onClose={onCloseAddAccount}
      onSuccess={(newUsername) => {
        showToast(`Đã thêm mới tài khoản "${newUsername}" vào kho!`, 'success');
        onDataChanged();
      }}
      showToast={showToast}
    />
    <LiveCheckerModal
      isOpen={isLiveCheckerOpen}
      onClose={onCloseLiveChecker}
      selectedUsernames={selectedUsernames}
      onFinished={onDataChanged}
      showToast={showToast}
    />
  </>
  );
};
