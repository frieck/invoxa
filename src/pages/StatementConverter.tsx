import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert, Button, Card, Checkbox, Group, List, Loader, Select, SimpleGrid, Stack, Text, Title,
} from '@mantine/core';
import { modals } from '@mantine/modals';
import { notifications } from '@mantine/notifications';
import { IconAlertCircle, IconColumns, IconDownload, IconFileUpload } from '@tabler/icons-react';
import { open, save } from '@tauri-apps/plugin-dialog';
import { readFile, writeFile } from '@tauri-apps/plugin-fs';
import ColumnMappingForm from '../components/Statement/ColumnMappingForm';
import ReviewGrid from '../components/Statement/ReviewGrid';
import { getJsonSetting, setSetting } from '../db/settings';
import { outsideMonth, withoutStatus } from '../statements/checks';
import { convertTransactions } from '../statements/convert';
import { buildFitIds } from '../statements/fitId';
import { readCsv } from '../statements/importers/csvTable';
import { headersChanged, importTable } from '../statements/importers/mapping';
import type { ColumnMapping, RowIssue } from '../statements/importers/mapping';
import { isPdf, readPdf } from '../statements/importers/pdfTable';
import { FileError } from '../statements/importers/table';
import type { FileProblem, StatementTable } from '../statements/importers/table';
import { isComplete, matchTemplate, pdfLayouts, templates } from '../statements/importers/templates';
import { directionFromText } from '../statements/importers/typeWords';
import { parseAmount } from '../statements/importers/values';
import { decimal } from '../statements/money';
import { generateOfx } from '../statements/ofx';
import { fetchPtax, PTAX_CURRENCIES } from '../statements/ptax';
import type { PtaxTable } from '../statements/ptax';
import type { AppliedRate, ConversionPolicy, Direction, ParsedTransaction, RatePolicy, ReviewedTransaction } from '../statements/types';
import { formatDayLocal, formatDecimal } from '../utils/format';

const MAPPINGS_KEY = 'statement_csv_mappings';
const OPTIONS_KEY = 'statement_options';

type Options = Pick<ConversionPolicy, 'quote' | 'day' | 'parity'>;

interface OpenFile {
  name: string;
  table: StatementTable;
  // Name of the ready-made template for these columns, if any.
  template: string | null;
}

interface Review {
  currency: string;
  transactions: ReviewedTransaction[];
  manualRates: Record<string, AppliedRate>;
  unread: RowIssue[];
  edited: boolean;
}

const unique = <T,>(values: T[]) => [...new Set(values)];

const TEMPLATE_NAMES = unique(templates.map((template) => template.name)).map((name) => {
  const formats = templates.filter((template) => template.name === name).map(({ pdf }) => (pdf ? 'PDF' : 'CSV'));
  return `${name} (${formats.join(', ')})`;
}).join(', ');
const PDF_NAMES = unique(templates.filter((template) => template.pdf).map((template) => template.name)).join(', ');

const sameColumns = (a: ColumnMapping, b: ColumnMapping) =>
  a.delimiter === b.delimiter && JSON.stringify(a.headers) === JSON.stringify(b.headers);

export default function StatementConverter() {
  const { t, i18n } = useTranslation();
  const [file, setFile] = useState<OpenFile | null>(null);
  const [fileProblem, setFileProblem] = useState<FileProblem | null>(null);
  const [mapping, setMapping] = useState<Partial<ColumnMapping> | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [options, setOptions] = useState<Options>({ quote: 'buy', day: 'previous', parity: {} });
  const [tables, setTables] = useState<PtaxTable[]>([]);
  const [ratesState, setRatesState] = useState<'loading' | 'ready' | 'error'>('ready');
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getJsonSetting<Options | null>(OPTIONS_KEY, null).then((saved) => saved && setOptions(saved));
  }, []);

  const updateOptions = (patch: Partial<Options>) => {
    const next = { ...options, ...patch };
    setOptions(next);
    setSetting(OPTIONS_KEY, JSON.stringify(next));
  };

  const startReview = useCallback(async (opened: OpenFile, chosen: ColumnMapping) => {
    const { statement, issues } = importTable(opened.table, chosen);
    // The institution, or else the columns, stands for the account: two banks can have a transaction
    // alike on the same day.
    const fitIds = await buildFitIds(opened.template ?? JSON.stringify(chosen.headers), statement.transactions);
    const unconfirmed = withoutStatus(statement.transactions);
    setMapping(chosen);
    setReview({
      currency: statement.currency,
      transactions: statement.transactions.map((original, index) => ({
        fitId: fitIds[index],
        original,
        direction: original.direction,
        nature: original.suggestedNature,
        description: original.suggestedDescription,
        included: !unconfirmed.includes(original),
        exclusionReason: '',
      })),
      manualRates: {},
      unread: issues,
      edited: false,
    });
  }, []);

  const chooseFile = async () => {
    const path = await open({ multiple: false, filters: [{ name: 'PDF, CSV', extensions: ['pdf', 'csv'] }] });
    if (!path) return;
    setFile(null);
    setReview(null);
    setMapping(null);
    setFileProblem(null);
    try {
      const bytes = await readFile(path);
      const table = isPdf(bytes) ? await readPdf(bytes, pdfLayouts) : readCsv(bytes);
      if (table.rows.length === 0) throw new FileError('no_transactions');
      const mappings = await getJsonSetting<ColumnMapping[]>(MAPPINGS_KEY, []);
      const known = mappings.find((m) => m.delimiter === table.delimiter && !headersChanged(m, table));
      const match = matchTemplate(table);
      const opened = { name: path.split(/[\\/]/).pop()!, table, template: match?.name ?? null };
      const ready = known ?? match?.mapping;
      if (ready && isComplete(ready)) await startReview(opened, ready);
      else setMapping(ready ?? null);
      setFile(opened);
    } catch (error) {
      if (!(error instanceof FileError)) throw error;
      setFileProblem(error.problem);
    }
  };

  const remember = async (chosen: ColumnMapping) => {
    const mappings = await getJsonSetting<ColumnMapping[]>(MAPPINGS_KEY, []);
    await setSetting(MAPPINGS_KEY, JSON.stringify([...mappings.filter((m) => !sameColumns(m, chosen)), chosen]));
  };

  const confirmMapping = async (chosen: ColumnMapping) => {
    await startReview(file!, chosen);
    await remember(chosen);
  };

  const typed = mapping?.amount?.kind === 'typed' ? mapping.amount : null;
  const typeOf = (original: ParsedTransaction) => (typed ? original.raw[typed.typeColumn].trim() : '');
  // A type that already has a meaning is left out: its row is pending for some other reason.
  const unknownTypes = typed ? unique((review?.transactions ?? [])
    .filter((tx) => tx.included && tx.direction === null)
    .map((tx) => typeOf(tx.original))
    .filter((type) => ![...typed.creditValues, ...typed.debitValues].includes(type) && directionFromText(type) === null)) : [];
  const ofType = (type: string) => review!.transactions.filter((tx) => tx.direction === null && typeOf(tx.original) === type);

  const classify = async (type: string, direction: Direction) => {
    const chosen = ofType(type).map((tx) => tx.fitId);
    setReview((r) => r && ({
      ...r,
      edited: true,
      transactions: r.transactions.map((tx) => (chosen.includes(tx.fitId) ? { ...tx, direction } : tx)),
    }));
    // An empty type can be anything next month, so it is asked every time.
    if (!typed || !type || !isComplete(mapping as ColumnMapping)) return;
    const list = direction === 'credit' ? 'creditValues' : 'debitValues';
    const taught = { ...mapping, amount: { ...typed, [list]: [...typed[list], type] } } as ColumnMapping;
    setMapping(taught);
    await remember(taught);
  };

  const unlessEdited = (action: () => void) => {
    if (!review?.edited) {
      action();
      return;
    }
    modals.openConfirmModal({
      title: t('statement.discardTitle'),
      children: <Text size="sm">{t('statement.discardMsg')}</Text>,
      labels: { confirm: t('statement.discard'), cancel: t('common.cancel') },
      confirmProps: { color: 'red' },
      onConfirm: action,
    });
  };

  const currencies = unique(review?.transactions.map((tx) => tx.original.currency) ?? []);
  const stablecoins = currencies.filter((c) => !/^[A-Z]{3}$/.test(c));
  const wanted = unique(currencies.map((c) => options.parity[c] ?? c)).filter((c) => PTAX_CURRENCIES.includes(c)).join();
  const dates = (review?.transactions.map((tx) => tx.original.date) ?? []).sort();
  const first = dates[0];
  const last = dates[dates.length - 1];

  useEffect(() => {
    let current = true;
    setTables([]);
    if (!wanted) {
      setRatesState('ready');
      return undefined;
    }
    setRatesState('loading');
    Promise.all(wanted.split(',').map((currency) => fetchPtax(currency, first, last))).then(
      (loaded) => {
        if (!current) return;
        setTables(loaded);
        setRatesState('ready');
      },
      () => current && setRatesState('error'),
    );
    return () => { current = false; };
  }, [wanted, first, last, attempt]);

  const conversion = useMemo(() => convertTransactions(
    review?.transactions ?? [],
    review?.currency ?? 'BRL',
    { output: 'BRL', ...options },
    tables,
    review?.manualRates,
  ), [review, options, tables]);

  const changeTransaction = (fitId: string, patch: Partial<ReviewedTransaction>) => setReview((r) => r && ({
    ...r,
    edited: true,
    transactions: r.transactions.map((tx) => (tx.fitId === fitId ? { ...tx, ...patch } : tx)),
  }));

  const typeRate = ({ fitId, original }: ReviewedTransaction, text: string) => {
    const value = parseAmount(text, text.includes(',') ? ',' : '.');
    if (text.trim() !== '' && value === null) return;
    setReview((r) => {
      if (!r) return r;
      const { [fitId]: _previous, ...manualRates } = r.manualRates;
      if (value !== null) {
        manualRates[fitId] = {
          source: 'manual', currency: options.parity[original.currency] ?? original.currency, date: original.date, value,
        };
      }
      return { ...r, edited: true, manualRates };
    });
  };

  const saveOfx = async () => {
    const months = unique(conversion.entries.map((e) => e.date.slice(0, 7))).sort();
    const period = unique([months[0], months[months.length - 1]]).join('_');
    const path = await save({
      defaultPath: `${file!.name.replace(/\.(csv|pdf)$/i, '')}_${period}_BRL.ofx`,
      filters: [{ name: 'OFX', extensions: ['ofx'] }],
    });
    if (!path) return;
    setSaving(true);
    try {
      await writeFile(path, generateOfx({ ...conversion, generatedAt: new Date() }));
      setReview((r) => r && ({ ...r, edited: false }));
      notifications.show({ message: t('statement.saved'), color: 'green' });
    } catch (e: unknown) {
      notifications.show({ message: String(e), color: 'red' });
    }
    setSaving(false);
  };

  const total = (sign: 1 | -1 | 0) => conversion.entries
    .map((e) => decimal(e.amount))
    .filter((amount) => sign === 0 || (sign === 1 ? amount.isPositive() : amount.isNegative()))
    .reduce((sum, amount) => sum.plus(amount), decimal('0'))
    .toFixed(2);
  const list = (transactions: ParsedTransaction[]) => transactions.map((tx) => [
    formatDayLocal(tx.date, i18n.language), tx.suggestedDescription, formatDecimal(tx.amount, i18n.language), tx.currency,
  ].join(' ')).join('; ');
  const originals = review?.transactions.map((tx) => tx.original) ?? [];
  const unconfirmed = withoutStatus(originals);
  const strays = outsideMonth(originals);

  const reais = (value: string) => `R$ ${formatDecimal(value, i18n.language)}`;

  const problems = unique(conversion.issues.map((i) => i.problem)).map((problem) => t(`statement.problem.${problem}`, {
    count: conversion.issues.filter((i) => i.problem === problem).length,
  }));
  const loadingRates = ratesState === 'loading';
  const canSave = !loadingRates && conversion.entries.length > 0 && conversion.issues.length === 0;

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <div>
          <Title order={2} fw={700}>{t('statement.title')}</Title>
          <Text size="sm" c="dimmed" maw={640}>
            {file ? file.name : t('statement.subtitle')}
            {file?.template && ` · ${t('statement.template', { name: file.template })}`}
          </Text>
          {!file && (
            <Text size="sm" c="dimmed" maw={640} mt="xs">
              {t('statement.templates', { names: TEMPLATE_NAMES })}
            </Text>
          )}
        </div>
        <Group gap="sm" wrap="nowrap">
          {review && (
            <Button
              variant="subtle" leftSection={<IconColumns size={16} />}
              onClick={() => unlessEdited(() => setReview(null))}
            >
              {t('statement.adjustColumns')}
            </Button>
          )}
          <Button
            variant={file ? 'light' : 'filled'} leftSection={<IconFileUpload size={16} />}
            onClick={() => unlessEdited(chooseFile)}
          >
            {t(file ? 'statement.changeFile' : 'statement.chooseFile')}
          </Button>
          {review && (
            <Button leftSection={<IconDownload size={16} />} disabled={!canSave} loading={saving} onClick={saveOfx}>
              {t('statement.saveOfx')}
            </Button>
          )}
        </Group>
      </Group>

      {fileProblem && (
        <Alert icon={<IconAlertCircle size={16} />} color="red">{t(`statement.fileProblem.${fileProblem}`, { names: PDF_NAMES })}</Alert>
      )}

      {file && !review && (
        <ColumnMappingForm key={file.name} table={file.table} initial={mapping} onConfirm={confirmMapping} />
      )}

      {review && (
        <>
          {review.unread.length > 0 && (
            <Alert icon={<IconAlertCircle size={16} />} color="yellow" title={t('statement.unread')}>
              <List size="sm">
                {review.unread.map((issue) => (
                  <List.Item key={issue.line}>
                    {t('statement.unreadLine', { line: issue.line })}: {t(`statement.rowProblem.${issue.problem}`)}
                    {' '}<Text span size="sm" c="dimmed">({issue.cells.filter(Boolean).join(' | ')})</Text>
                  </List.Item>
                ))}
              </List>
            </Alert>
          )}

          {unconfirmed.length > 0 && (
            <Alert icon={<IconAlertCircle size={16} />} color="yellow" title={t('statement.noStatusTitle')}>
              {t('statement.noStatusMsg', { rows: list(unconfirmed) })}
            </Alert>
          )}
          {strays.length > 0 && (
            <Alert icon={<IconAlertCircle size={16} />} color="yellow" title={t('statement.otherMonthTitle')}>
              {t('statement.otherMonthMsg', { rows: list(strays) })}
            </Alert>
          )}

          <Card p="lg">
            <Group align="flex-end" gap="lg">
              <Select
                label={t('statement.quote')}
                data={(['buy', 'sell'] as const).map((value) => ({ value, label: t(`statement.quotes.${value}`) }))}
                value={options.quote}
                onChange={(value) => updateOptions({ quote: value as RatePolicy['quote'] })}
                allowDeselect={false}
              />
              <Select
                label={t('statement.day')}
                data={(['previous', 'same'] as const).map((value) => ({ value, label: t(`statement.days.${value}`) }))}
                value={options.day}
                onChange={(value) => updateOptions({ day: value as RatePolicy['day'] })}
                allowDeselect={false}
              />
              <Text size="xs" c="dimmed" pb={8}>{t('statement.policyHint')}</Text>
            </Group>
            {stablecoins.map((currency) => (
              <Checkbox
                key={currency} mt="md"
                label={t('statement.parity', { currency })}
                checked={options.parity[currency] === 'USD'}
                onChange={(e) => {
                  const { [currency]: _accepted, ...parity } = options.parity;
                  updateOptions({ parity: e.currentTarget.checked ? { ...parity, [currency]: 'USD' } : parity });
                }}
              />
            ))}
          </Card>

          {loadingRates && (
            <Group gap="xs"><Loader size="xs" /><Text size="sm">{t('statement.ratesLoading')}</Text></Group>
          )}
          {ratesState === 'error' && (
            <Alert icon={<IconAlertCircle size={16} />} color="red">
              <Group justify="space-between">
                {t('statement.ratesError')}
                <Button size="xs" variant="light" color="red" onClick={() => setAttempt((n) => n + 1)}>
                  {t('statement.retry')}
                </Button>
              </Group>
            </Alert>
          )}
          {!loadingRates && problems.length > 0 && (
            <Alert icon={<IconAlertCircle size={16} />} color="orange">
              {t('statement.pending', { problems: problems.join('; ') })}
              {unknownTypes.map((type) => (
                <Group key={type} gap="xs" mt="xs">
                  <Text size="sm">
                    {t('statement.classify', { type: type || t('statement.emptyType'), count: ofType(type).length })}
                  </Text>
                  {(['credit', 'debit'] as const).map((direction) => (
                    <Button key={direction} size="compact-xs" variant="light" onClick={() => classify(type, direction)}>
                      {t(`statement.directions.${direction}`)}
                    </Button>
                  ))}
                </Group>
              ))}
              {unknownTypes.some(Boolean) && <Text size="xs" c="dimmed" mt="xs">{t('statement.rememberTypes')}</Text>}
            </Alert>
          )}

          <Card p="md">
            <ReviewGrid
              transactions={review.transactions}
              conversion={conversion}
              loadingRates={loadingRates}
              onChange={changeTransaction}
              onRateTyped={typeRate}
            />
          </Card>

          <SimpleGrid cols={4}>
            {[
              [t('statement.totalIncluded'), `${review.transactions.filter((tx) => tx.included).length} / ${review.transactions.length}`],
              [t('statement.totalCredits'), reais(total(1))],
              [t('statement.totalDebits'), reais(total(-1))],
              [t('statement.totalNet'), reais(total(0))],
            ].map(([label, value]) => (
              <Card key={label} p="md">
                <Text size="xs" c="dimmed">{label}</Text>
                <Text fw={700}>{value}</Text>
              </Card>
            ))}
          </SimpleGrid>
        </>
      )}
    </Stack>
  );
}
