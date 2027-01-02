import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Autocomplete, Button, Card, Group, MultiSelect, ScrollArea, SegmentedControl, Select, SimpleGrid, Stack, Table, Text,
} from '@mantine/core';
import type { StatementTable } from '../../statements/importers/table';
import type { AmountMapping, ColumnMapping, ReceivedSide } from '../../statements/importers/mapping';
import { directionFromText } from '../../statements/importers/typeWords';
import { possibleDateOrders, possibleDecimalSeparators } from '../../statements/importers/values';
import type { DateOrder, DecimalSeparator } from '../../statements/importers/values';
import { PTAX_CURRENCIES } from '../../statements/ptax';

const PREVIEW_ROWS = 5;

interface Draft {
  // Like `received`, comes only from a ready-made template.
  emptyDescription: string | undefined;
  dateColumn: string | null;
  dateOrder: DateOrder | null;
  descriptionColumn: string | null;
  kind: AmountMapping['kind'];
  amountColumn: string | null;
  creditColumn: string | null;
  debitColumn: string | null;
  typeColumn: string | null;
  creditValues: string[];
  debitValues: string[];
  // Comes only from a ready-made template, and holds while its amount column does.
  received: ReceivedSide | undefined;
  decimalSeparator: DecimalSeparator | null;
  currencyColumn: string | null;
  fixedCurrency: string;
  feeColumn: string | null;
  feeIncluded: boolean;
  feeCurrencyColumn: string | null;
  statusColumn: string | null;
  idColumn: string | null;
}

function toDraft(mapping: Partial<ColumnMapping> | null): Draft {
  const amount = mapping?.amount;
  const currency = mapping?.currency;
  return {
    emptyDescription: mapping?.emptyDescription,
    dateColumn: mapping?.dateColumn ?? null,
    dateOrder: mapping?.dateOrder ?? null,
    descriptionColumn: mapping?.descriptionColumn ?? null,
    kind: amount?.kind ?? 'signed',
    amountColumn: amount && amount.kind !== 'split' ? amount.column : null,
    creditColumn: amount?.kind === 'split' ? amount.creditColumn : null,
    debitColumn: amount?.kind === 'split' ? amount.debitColumn : null,
    typeColumn: amount?.kind === 'typed' ? amount.typeColumn : null,
    creditValues: amount?.kind === 'typed' ? amount.creditValues : [],
    debitValues: amount?.kind === 'typed' ? amount.debitValues : [],
    received: amount?.kind === 'typed' ? amount.received : undefined,
    decimalSeparator: mapping?.decimalSeparator ?? null,
    currencyColumn: currency && 'column' in currency ? currency.column : null,
    fixedCurrency: currency && 'fixed' in currency ? currency.fixed : 'USD',
    feeColumn: mapping?.fee?.column ?? null,
    feeIncluded: mapping?.fee?.included ?? true,
    feeCurrencyColumn: mapping?.fee?.currencyColumn ?? null,
    statusColumn: mapping?.statusColumn ?? null,
    idColumn: mapping?.idColumn ?? null,
  };
}

function toAmount(d: Draft): AmountMapping | null {
  if (d.kind === 'split') {
    return d.creditColumn && d.debitColumn
      ? { kind: 'split', creditColumn: d.creditColumn, debitColumn: d.debitColumn } : null;
  }
  if (!d.amountColumn) return null;
  if (d.kind === 'signed') return { kind: 'signed', column: d.amountColumn };
  return d.typeColumn ? {
    kind: 'typed', column: d.amountColumn, typeColumn: d.typeColumn,
    creditValues: d.creditValues, debitValues: d.debitValues, received: d.received,
  } : null;
}

function toMapping(d: Draft, table: StatementTable): ColumnMapping | null {
  const amount = toAmount(d);
  const fixed = d.fixedCurrency.trim().toUpperCase();
  if (!d.dateColumn || !d.dateOrder || !d.descriptionColumn || !amount || !d.decimalSeparator) return null;
  if (!d.currencyColumn && !/^[A-Z][A-Z0-9]{2,9}$/.test(fixed)) return null;
  return {
    delimiter: table.delimiter,
    headers: table.headers,
    dateColumn: d.dateColumn,
    dateOrder: d.dateOrder,
    descriptionColumn: d.descriptionColumn,
    emptyDescription: d.emptyDescription,
    decimalSeparator: d.decimalSeparator,
    amount,
    currency: d.currencyColumn ? { column: d.currencyColumn } : { fixed },
    fee: d.feeColumn
      ? { column: d.feeColumn, currencyColumn: d.feeCurrencyColumn, included: d.feeIncluded } : null,
    statusColumn: d.statusColumn,
    idColumn: d.idColumn,
  };
}

interface Props {
  table: StatementTable;
  initial: Partial<ColumnMapping> | null;
  onConfirm: (mapping: ColumnMapping) => void;
}

export default function ColumnMappingForm({ table, initial, onConfirm }: Props) {
  const { t } = useTranslation();
  const columnValues = (column: string | null) => {
    const index = column === null ? -1 : table.headers.indexOf(column);
    return index === -1 ? [] : table.rows.map((row) => row.cells[index] ?? '');
  };
  const typesIn = (column: string | null) => [...new Set(columnValues(column).map((v) => v.trim()).filter(Boolean))];
  const sortTypes = (column: string | null) => ({
    creditValues: typesIn(column).filter((type) => directionFromText(type) === 'credit'),
    debitValues: typesIn(column).filter((type) => directionFromText(type) === 'debit'),
  });

  const [draft, setDraft] = useState(() => {
    const d = toDraft(initial);
    return d.creditValues.length + d.debitValues.length > 0 ? d : { ...d, ...sortTypes(d.typeColumn) };
  });
  const mapping = toMapping(draft, table);

  const amountValues = (d: Draft) =>
    (d.kind === 'split' ? [d.creditColumn, d.debitColumn] : [d.amountColumn]).flatMap(columnValues);

  const dateOrders = possibleDateOrders(columnValues(draft.dateColumn));
  const separators = possibleDecimalSeparators(amountValues(draft));
  const hint = (chosen: unknown, options: unknown[]) => {
    if (options.length === 0) return t('statement.mapping.noMatch');
    return !chosen && options.length > 1 ? t('statement.mapping.ambiguous') : undefined;
  };

  const only = <T,>(options: T[]) => (options.length === 1 ? options[0] : null);
  const update = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const updateAmount = (patch: Partial<Draft>) => setDraft((d) => {
    const next = { ...d, ...patch };
    return { ...next, decimalSeparator: only(possibleDecimalSeparators(amountValues(next))) };
  });

  const typeValues = typesIn(draft.typeColumn);
  const column = (label: string, key: keyof Draft, onChange: (value: string | null) => void, optional = false) => (
    <Select
      label={label}
      data={table.headers}
      value={draft[key] as string | null}
      onChange={onChange}
      searchable
      required={!optional}
      clearable={optional}
      placeholder={optional ? t('statement.mapping.none') : undefined}
    />
  );

  return (
    <Stack gap="lg">
      <Card p="lg">
        <ScrollArea>
          <Table withTableBorder withColumnBorders fz="xs" style={{ whiteSpace: 'nowrap' }}>
            <Table.Thead>
              <Table.Tr>{table.headers.map((h) => <Table.Th key={h}>{h}</Table.Th>)}</Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {table.rows.slice(0, PREVIEW_ROWS).map((row) => (
                <Table.Tr key={row.line}>
                  {table.headers.map((h, i) => <Table.Td key={h}>{row.cells[i]}</Table.Td>)}
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </ScrollArea>
      </Card>

      <Card p="lg">
        <Stack gap="md">
          <div>
            <Text fw={600}>{t('statement.mapping.title')}</Text>
            <Text size="sm" c="dimmed">{t('statement.mapping.help')}</Text>
          </div>

          <SimpleGrid cols={3}>
            {column(t('statement.mapping.date'), 'dateColumn', (dateColumn) =>
              update({ dateColumn, dateOrder: only(possibleDateOrders(columnValues(dateColumn))) }))}
            <Select
              label={t('statement.mapping.dateOrder')}
              required
              disabled={!draft.dateColumn}
              data={(['DMY', 'MDY', 'YMD'] as const).map((value) => ({
                value, label: t(`statement.mapping.dateOrders.${value}`),
              }))}
              value={draft.dateOrder}
              onChange={(value) => update({ dateOrder: value as DateOrder | null })}
              error={draft.dateColumn ? hint(draft.dateOrder, dateOrders) : undefined}
            />
            {column(t('statement.mapping.description'), 'descriptionColumn', (descriptionColumn) =>
              update({ descriptionColumn }))}
          </SimpleGrid>

          <Stack gap={4}>
            <Text size="sm" fw={500}>{t('statement.mapping.amountKind')}</Text>
            <SegmentedControl
              style={{ alignSelf: 'flex-start' }}
              value={draft.kind}
              onChange={(kind) => updateAmount({ kind: kind as Draft['kind'] })}
              data={(['signed', 'split', 'typed'] as const).map((value) => ({
                value, label: t(`statement.mapping.${value}`),
              }))}
            />
          </Stack>

          <SimpleGrid cols={3}>
            {draft.kind === 'split' ? (
              <>
                {column(t('statement.mapping.credit'), 'creditColumn', (creditColumn) => updateAmount({ creditColumn }))}
                {column(t('statement.mapping.debit'), 'debitColumn', (debitColumn) => updateAmount({ debitColumn }))}
              </>
            ) : column(t('statement.mapping.amount'), 'amountColumn', (amountColumn) =>
              updateAmount({ amountColumn, received: undefined }))}
            {draft.kind === 'typed' && column(t('statement.mapping.type'), 'typeColumn', (typeColumn) =>
              update({ typeColumn, ...sortTypes(typeColumn) }))}
            <Select
              label={t('statement.mapping.decimalSeparator')}
              required
              disabled={amountValues(draft).length === 0}
              data={[
                { value: '.', label: t('statement.mapping.decimalSeparators.dot') },
                { value: ',', label: t('statement.mapping.decimalSeparators.comma') },
              ]}
              value={draft.decimalSeparator}
              onChange={(value) => update({ decimalSeparator: value as DecimalSeparator | null })}
              error={amountValues(draft).length > 0 ? hint(draft.decimalSeparator, separators) : undefined}
            />
          </SimpleGrid>

          {draft.kind === 'typed' && draft.typeColumn && (
            <SimpleGrid cols={2}>
              <MultiSelect
                label={t('statement.mapping.creditValues')}
                data={[...new Set([...draft.creditValues, ...typeValues])].filter((v) => !draft.debitValues.includes(v))}
                value={draft.creditValues}
                onChange={(creditValues) => update({ creditValues })}
              />
              <MultiSelect
                label={t('statement.mapping.debitValues')}
                data={[...new Set([...draft.debitValues, ...typeValues])].filter((v) => !draft.creditValues.includes(v))}
                value={draft.debitValues}
                onChange={(debitValues) => update({ debitValues })}
              />
            </SimpleGrid>
          )}

          <SimpleGrid cols={3}>
            <Select
              label={t('statement.mapping.currencyColumn')}
              data={table.headers}
              value={draft.currencyColumn}
              onChange={(currencyColumn) => update({ currencyColumn })}
              searchable
              clearable
              placeholder={t('statement.mapping.fixedCurrency')}
            />
            {!draft.currencyColumn && (
              <Autocomplete
                label={t('statement.mapping.currency')}
                required
                data={[...PTAX_CURRENCIES, 'USDC', 'USDT']}
                value={draft.fixedCurrency}
                onChange={(fixedCurrency) => update({ fixedCurrency })}
              />
            )}
          </SimpleGrid>

          <SimpleGrid cols={3}>
            {column(t('statement.mapping.fee'), 'feeColumn', (feeColumn) => update({ feeColumn }), true)}
            {draft.feeColumn && (
              <>
                <Select
                  label={t('statement.mapping.feeIncluded')}
                  data={[
                    { value: 'inside', label: t('statement.mapping.feeInside') },
                    { value: 'separate', label: t('statement.mapping.feeSeparate') },
                  ]}
                  value={draft.feeIncluded ? 'inside' : 'separate'}
                  onChange={(value) => update({ feeIncluded: value === 'inside' })}
                  allowDeselect={false}
                />
                <Select
                  label={t('statement.mapping.feeCurrency')}
                  data={table.headers}
                  value={draft.feeCurrencyColumn}
                  onChange={(feeCurrencyColumn) => update({ feeCurrencyColumn })}
                  clearable
                  placeholder={t('statement.mapping.feeCurrencySame')}
                />
              </>
            )}
          </SimpleGrid>

          <SimpleGrid cols={3}>
            {column(t('statement.mapping.status'), 'statusColumn', (statusColumn) => update({ statusColumn }), true)}
            {column(t('statement.mapping.id'), 'idColumn', (idColumn) => update({ idColumn }), true)}
          </SimpleGrid>

          <Group justify="flex-end">
            <Button disabled={!mapping} onClick={() => mapping && onConfirm(mapping)}>
              {t('statement.mapping.continue')}
            </Button>
          </Group>
        </Stack>
      </Card>
    </Stack>
  );
}
