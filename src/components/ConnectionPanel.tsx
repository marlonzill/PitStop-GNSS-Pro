import React from 'react';
import { Bluetooth, BluetoothConnected, ChevronDown, RefreshCw } from 'lucide-react';
import type { BluetoothDeviceInfo, ConnectionState } from '../types/gnss';

interface DeviceSelectorBarProps {
  devices: BluetoothDeviceInfo[];
  selectedAddress: string;
  onSelectDevice: (address: string) => void;
  onRefreshDevices: () => void;
  isRefreshing: boolean;
  disabled: boolean;
}

export const DeviceSelectorBar: React.FC<DeviceSelectorBarProps> = ({
  devices,
  selectedAddress,
  onSelectDevice,
  onRefreshDevices,
  isRefreshing,
  disabled,
}) => {
  return (
    <div className="flex items-center gap-2">
      <div className="relative flex-1 min-w-0">
        <Bluetooth className="w-4 h-4 text-[#DC2626] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <select
          aria-label="Selecionar receptor Bluetooth GNSS"
          value={selectedAddress}
          disabled={disabled || devices.length === 0}
          onChange={(e) => onSelectDevice(e.target.value)}
          className="w-full min-h-[48px] pl-10 pr-8 py-2.5 rounded-xl bg-[#111827] border border-slate-800 text-sm font-semibold text-white appearance-none truncate focus:outline-none focus:border-[#DC2626] disabled:opacity-60 cursor-pointer"
        >
          {devices.length === 0 ? (
            <option value="">Nenhum receptor pareado encontrado</option>
          ) : (
            devices.map((dev) => {
              const tag =
                dev.deviceType === 'garmin'
                  ? ' (10 Hz · Recomendado)'
                  : dev.maxRateHz
                    ? ` (${dev.maxRateHz} Hz)`
                    : '';
              return (
                <option key={dev.address} value={dev.address} className="bg-[#111827] text-white">
                  {dev.name}
                  {tag}
                </option>
              );
            })
          )}
        </select>
        <ChevronDown className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
      </div>

      <button
        type="button"
        onClick={onRefreshDevices}
        disabled={isRefreshing || disabled}
        aria-label="Atualizar lista de dispositivos Bluetooth"
        title="Atualizar Lista"
        className="min-h-[48px] min-w-[48px] rounded-xl bg-[#111827] border border-slate-800 hover:border-slate-700 disabled:opacity-50 flex items-center justify-center text-slate-200 transition-colors shrink-0 cursor-pointer"
      >
        <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-[#DC2626]' : ''}`} />
      </button>
    </div>
  );
};

interface PrimaryConnectButtonProps {
  connectionState: ConnectionState;
  hasSelectedDevice: boolean;
  onConnectToggle: () => void;
}

export const PrimaryConnectButton: React.FC<PrimaryConnectButtonProps> = ({
  connectionState,
  hasSelectedDevice,
  onConnectToggle,
}) => {
  const isConnected = connectionState === 'connected' || connectionState === 'reconnecting';
  const isConnecting = connectionState === 'connecting';

  return (
    <button
      type="button"
      disabled={isConnecting || (!isConnected && !hasSelectedDevice)}
      onClick={onConnectToggle}
      className={`w-full min-h-[54px] h-[54px] px-4 rounded-xl font-display font-bold tracking-wide uppercase transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 active:scale-[0.99] whitespace-nowrap ${
        isConnected
          ? 'bg-[#0B0F17] border-2 border-[#DC2626] text-white hover:bg-[#DC2626]/15 text-xs sm:text-sm'
          : 'bg-[#DC2626] hover:bg-[#B91C1C] text-white shadow-lg shadow-[#DC2626]/20 text-sm sm:text-base'
      }`}
    >
      {isConnecting ? (
        <>
          <RefreshCw className="w-5 h-5 animate-spin shrink-0" />
          <span>CONECTANDO...</span>
        </>
      ) : isConnected ? (
        <>
          <BluetoothConnected className="w-4 h-4 sm:w-5 sm:h-5 text-[#EF4444] shrink-0" />
          <span>DESCONECTAR (VOLTAR GPS INTERNO)</span>
        </>
      ) : (
        <>
          <Bluetooth className="w-5 h-5 shrink-0" />
          <span>CONECTAR &amp; ASSUMIR GPS</span>
        </>
      )}
    </button>
  );
};
