import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { AgGridReact } from 'ag-grid-react';
import type { CellEditRequestEvent, ColDef } from 'ag-grid-community';
import type { ConversionProblem, ConversionResult, ConvertedEntry } from '../../statements/convert';
import type { ReviewedTransaction } from '../../statements/types';
import { agTheme } from '../../utils/agTheme';
import { formatDayLocal, formatDecimal } from '../../utils/format';

interface Row {
  tx: ReviewedTransaction;
  entry: ConvertedEntry | undefined;
  problem: ConversionProblem | undefined;
}

interface Props {
  transactions: ReviewedTransaction[];
  conversion: ConversionResult;
  loadingRates: boolean;
  onChange: (fitId: string, patch: Partial<ReviewedTransaction>) => void;
  onRateTyped: (tx: ReviewedTransaction, text: string) => void;
}

const MUTED = { color: 'var(--mantine-color-dimmed)' };
const ATTENTION = { color: 'var(--mantine-color-orange-6)', fontWeight: 600 };

export default function ReviewGrid({ transactions, conversion, loadingRates, onChange, onRateTyped }: Props) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;

  const rows = useMemo<Row[]>(() => {
    const entries = new Map(conversion.entries.map((e) => [e.fitId, e]));
    const problems = new Map(conversion.issues.map((i) => [i.fitId, i.problem]));
    return transactions.map((tx) => ({ tx, entry: entries.get(tx.fitId), problem: problems.get(tx.fitId) }));
  }, [transactions, conversion]);

  const hasFee = transactions.some((tx) => tx.original.fee);
  const hasStatus = transactions.some((tx) => tx.original.status);
  const needsRate = (row: Row | undefined) => !loadingRates
    && (row?.problem === 'missing_rate' || row?.problem === 'invalid_manual_rate' || row?.entry?.rate?.source === 'manual');

  const columnDefs: ColDef<Row>[] = [
    {
      colId: 'included', headerName: t('statement.included'), width: 80, editable: true,
      cellDataType: 'boolean', valueGetter: (p) => p.data!.tx.included,
    },
    {
      colId: 'date', headerName: t('statement.date'), width: 110,
      valueGetter: (p) => p.data!.tx.original.date,
      valueFormatter: (p) => formatDayLocal(p.value, locale),
    },
    {
      colId: 'description', headerName: t('statement.description'), flex: 1, minWidth: 160,
      editable: true, valueGetter: (p) => p.data!.tx.description,
    },
    {
      colId: 'direction', headerName: t('statement.direction'), width: 95, editable: true,
      cellEditor: 'agSelectCellEditor',
      // The editor opens on its first value, and leaving it must not count as a choice.
      cellEditorParams: (p: { value: string }) => ({ values: [...(p.value ? [] : ['']), 'credit', 'debit'] }),
      valueGetter: (p) => p.data!.tx.direction ?? '',
      valueFormatter: (p) => t(p.value ? `statement.directions.${p.value as 'credit' | 'debit'}` : 'statement.chooseDirection'),
      cellStyle: (p) => (!p.value && p.data?.tx.included ? ATTENTION : { color: 'inherit', fontWeight: 400 }),
    },
    {
      colId: 'amount', headerName: t('statement.amount'), width: 155, type: 'rightAligned',
      valueGetter: (p) => Number(p.data!.tx.original.amount) * (p.data!.tx.direction === 'debit' ? -1 : 1),
      valueFormatter: (p) => `${formatDecimal(String(p.value), locale)} ${p.data!.tx.original.currency}`,
    },
    {
      colId: 'fee', headerName: t('statement.fee'), width: 120, type: 'rightAligned', hide: !hasFee,
      valueGetter: (p) => p.data!.tx.original.fee,
      valueFormatter: (p) => (p.value ? `${formatDecimal(p.value, locale)} ${p.data!.tx.original.feeCurrency}` : ''),
    },
    {
      colId: 'status', headerName: t('statement.status'), width: 105, hide: !hasStatus,
      valueGetter: (p) => p.data!.tx.original.status ?? '',
      valueFormatter: (p) => p.value || t('statement.noStatus'),
      cellStyle: (p) => (p.value ? { color: 'inherit', fontWeight: 400 } : ATTENTION),
    },
    {
      colId: 'rate', headerName: t('statement.rate'), width: 150, type: 'rightAligned',
      editable: (p) => needsRate(p.data),
      valueGetter: (p) => p.data!.entry?.rate?.value ?? '',
      valueFormatter: (p) => {
        const rate = p.data!.entry?.rate;
        if (!rate) return needsRate(p.data ?? undefined) ? t('statement.typeRate') : '';
        const source = rate.source === 'manual' ? t('statement.manualRate') : formatDayLocal(rate.date, locale, false);
        return `${formatDecimal(rate.value, locale, 4)} (${source})`;
      },
      cellStyle: (p) => (!p.value ? ATTENTION : { ...MUTED, fontWeight: 400 }),
    },
    {
      colId: 'converted', headerName: t('statement.converted'), width: 125, pinned: 'right', type: 'rightAligned',
      valueGetter: (p) => (p.data!.entry ? Number(p.data!.entry.amount) : null),
      valueFormatter: (p) => (p.data!.entry ? formatDecimal(p.data!.entry.amount, locale) : '—'),
    },
  ];

  const handleEdit = ({ colDef, data, newValue }: CellEditRequestEvent<Row>) => {
    const { tx } = data;
    if (colDef.colId === 'included') onChange(tx.fitId, { included: newValue });
    if (colDef.colId === 'description') onChange(tx.fitId, { description: (newValue ?? '').trim() });
    if (colDef.colId === 'direction') onChange(tx.fitId, { direction: newValue || null });
    if (colDef.colId === 'rate') onRateTyped(tx, newValue ?? '');
  };

  const fitsOnScreen = rows.length <= 10;

  return (
    <div style={{ height: fitsOnScreen ? undefined : 480 }}>
      <AgGridReact<Row>
        theme={agTheme}
        rowData={rows}
        domLayout={fitsOnScreen ? 'autoHeight' : 'normal'}
        columnDefs={columnDefs}
        getRowId={(p) => p.data.tx.fitId}
        defaultColDef={{ sortable: true, resizable: true }}
        rowClassRules={{ 'statement-row-excluded': (p) => !p.data?.tx.included }}
        readOnlyEdit
        singleClickEdit
        stopEditingWhenCellsLoseFocus
        onCellEditRequest={handleEdit}
      />
    </div>
  );
}
