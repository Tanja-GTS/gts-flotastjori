import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Group, Modal, Select, Table, Text, TextInput, Title } from '@mantine/core';
import { useI18n } from './i18n';
import { createDutyChange, deleteDutyChange, fetchDutySchedule } from './data/backendApi';
import { DUTY_CHANGED_EVENT, HANDOVER_TIME, formatDutyDay } from './dutyFormat';
import './drivers.css';

// "Manager on duty": who is on duty the next 8 weeks (the normal rota plus
// changes), and the managers' own changes. Normal weeks are never typed in;
// a change is a row in DutyChanges and wins over the rota while it lasts.
// Iceland is UTC all year, so every time here is shown and entered as UTC.

// "2026-12-04T16:00:00.000Z" -> "2026-12-04" for a date input. Handover is always 16:00.
const toInput = (iso) => (iso ? String(iso).slice(0, 10) : '');

const EMPTY_FORM = { managerId: '', start: '', end: '', note: '' };

export default function Duty() {
  const { t, locale } = useI18n();
  const when = (iso) => formatDutyDay(iso, locale);

  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [note, setNote] = useState('');

  const [form, setForm] = useState(null); // null = closed
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const [removing, setRemoving] = useState(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState('');

  const load = useCallback(async () => {
    setLoadError('');
    try {
      setData(await fetchDutySchedule());
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function afterChange(message) {
    setNote(message);
    await load();
    window.dispatchEvent(new Event(DUTY_CHANGED_EVENT));
  }

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  }

  function openForm(prefill = {}) {
    setForm({ ...EMPTY_FORM, ...prefill });
    setFormError('');
    setNote('');
  }

  function closeForm() {
    if (saving) return;
    setForm(null);
    setFormError('');
  }

  const setField = (key) => (e) => {
    const value = e?.target ? e.target.value : e;
    setForm((f) => ({ ...f, [key]: value ?? '' }));
    setFormError('');
  };

  async function handleSave() {
    if (!form) return;
    setSaving(true);
    setFormError('');
    try {
      await createDutyChange({
        ...form,
        start: `${form.start}T${HANDOVER_TIME}`,
        end: `${form.end}T${HANDOVER_TIME}`,
      });
      setForm(null);
      await afterChange(t('duty.add.saved'));
    } catch (e) {
      setFormError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  async function handleRemove() {
    if (!removing) return;
    setRemoveBusy(true);
    setRemoveError('');
    try {
      await deleteDutyChange(removing.id);
      setRemoving(null);
      await afterChange(t('duty.delete.done'));
    } catch (e) {
      setRemoveError(e instanceof Error ? e.message : String(e));
    } finally {
      setRemoveBusy(false);
    }
  }

  const canEdit = Boolean(data?.canEdit);
  const managerOptions = (data?.managers || []).map((m) => ({ value: m.id, label: m.name }));

  return (
    <div className="driversPage dutyPage">
      <div className="driversBreadcrumbs" aria-label={t('drivers.breadcrumbs.label')}>
        <Link to="/" className="driversBreadcrumbs__link">
          {t('drivers.breadcrumbs.home')}
        </Link>
        <span className="driversBreadcrumbs__sep">/</span>
        <span className="driversBreadcrumbs__current">{t('duty.title')}</span>
      </div>

      <Title order={2} className="driversTitle">
        {t('duty.title')}
      </Title>

      {data && (
        <p className="dutyPage__now">
          {data.onDuty
            ? t('duty.now', { name: data.onDuty.name, until: when(data.onDuty.until) })
            : t('duty.nobody')}
        </p>
      )}

      <Group className="driversActions">
        {canEdit && (
          <Button onClick={() => openForm()} disabled={!data}>
            {t('duty.add.button')}
          </Button>
        )}
        <Button variant="default" onClick={handleRefresh} loading={refreshing}>
          {t('duty.refresh')}
        </Button>
      </Group>

      {data && !canEdit && (
        <p className="dutyPage__hint">
          {t('duty.readOnly')}{' '}
          {data.signedInAs ? t('duty.signedInAs', { email: data.signedInAs }) : t('duty.notRecognised')}
        </p>
      )}

      {note && (
        <div className="driversSavedNote" role="status">
          {note}
        </div>
      )}

      {loadError && (
        <div role="alert" className="busesNotice busesNotice--error">
          {loadError}
        </div>
      )}

      {!data && !loadError && <Text>{t('duty.loading')}</Text>}

      {data && !data.rotationSet && <p className="busesNotice">{t('duty.noRotation')}</p>}

      {data?.weeks?.length > 0 && (
        <>
          <Title order={4} className="dutyPage__section">
            {t('duty.weeksTitle')}
          </Title>
          <div className="driversTableWrap busesTableWrap">
            <Table striped withTableBorder withColumnBorders>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('duty.week')}</Table.Th>
                  <Table.Th>{t('duty.onDuty')}</Table.Th>
                  {canEdit && <Table.Th className="driversTable__actionCol" aria-label={t('duty.changeWeek')} />}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.weeks.map((w) => {
                  const whole = w.segments.length === 1 ? w.segments[0] : null;
                  return (
                    <Table.Tr key={w.from}>
                      <Table.Td className="dutyPage__weekCell">
                        {when(w.from)} – {when(w.to)}
                      </Table.Td>
                      <Table.Td>
                        {whole ? (
                          <>
                            <strong>{whole.name || '–'}</strong>
                            {whole.changed && (
                              <span className="dutyPage__changed">
                                {t('duty.changed')} · {t('duty.normally', { name: w.rotation || '–' })}
                              </span>
                            )}
                          </>
                        ) : (
                          <ul className="dutyPage__segments">
                            {w.segments.map((sg) => (
                              <li key={sg.from}>
                                <strong>{sg.name || '–'}</strong>{' '}
                                <span className="dutyPage__segTime">
                                  {when(sg.from)} – {when(sg.to)}
                                </span>
                                {sg.changed && <span className="dutyPage__changed">{t('duty.changed')}</span>}
                              </li>
                            ))}
                          </ul>
                        )}
                      </Table.Td>
                      {canEdit && (
                        <Table.Td className="driversTable__actionCol">
                          <Button
                            size="compact-sm"
                            variant="subtle"
                            onClick={() => openForm({ start: toInput(w.from), end: toInput(w.to) })}
                          >
                            {t('duty.changeWeek')}
                          </Button>
                        </Table.Td>
                      )}
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </div>
        </>
      )}

      {data && (
        <>
          <Title order={4} className="dutyPage__section">
            {t('duty.changesTitle')}
          </Title>
          {data.changes.length === 0 ? (
            <Text size="sm">{t('duty.noChanges')}</Text>
          ) : (
            <div className="driversTableWrap busesTableWrap">
              <Table striped withTableBorder withColumnBorders>
                <Table.Tbody>
                  {data.changes.map((c) => (
                    <Table.Tr key={c.id}>
                      <Table.Td>
                        <strong>{c.name}</strong>
                      </Table.Td>
                      <Table.Td className="dutyPage__weekCell">
                        {when(c.from)} – {when(c.to)}
                      </Table.Td>
                      <Table.Td>{c.note}</Table.Td>
                      {canEdit && (
                        <Table.Td className="driversTable__actionCol">
                          <Button
                            size="compact-sm"
                            variant="subtle"
                            color="red"
                            onClick={() => {
                              setRemoving(c);
                              setRemoveError('');
                              setNote('');
                            }}
                          >
                            {t('duty.delete.button')}
                          </Button>
                        </Table.Td>
                      )}
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </div>
          )}
          <p className="dutyPage__hint">{t('duty.timesNote')}</p>
        </>
      )}

      <Modal opened={form != null} onClose={closeForm} title={t('duty.add.title')} centered>
        {form && (
          <div className="driversAddForm">
            <Select
              label={t('duty.add.manager')}
              data={managerOptions}
              value={form.managerId || null}
              onChange={setField('managerId')}
              allowDeselect={false}
              comboboxProps={{ withinPortal: true }}
            />
            <TextInput type="date" label={t('duty.add.from')} value={form.start} onChange={setField('start')} />
            <TextInput type="date" label={t('duty.add.to')} value={form.end} onChange={setField('end')} />
            <TextInput
              label={t('duty.add.note')}
              placeholder={t('duty.add.notePlaceholder')}
              value={form.note}
              onChange={setField('note')}
              maxLength={200}
            />
            {formError && (
              <div role="alert" style={{ fontSize: 13, color: '#b00020', fontWeight: 600 }}>
                {formError}
              </div>
            )}
            <Group justify="flex-end" mt="sm">
              <Button variant="default" onClick={closeForm} disabled={saving}>
                {t('common.cancel')}
              </Button>
              <Button onClick={handleSave} loading={saving} disabled={!form.managerId || !form.start || !form.end}>
                {t('duty.add.save')}
              </Button>
            </Group>
          </div>
        )}
      </Modal>

      <Modal
        opened={removing != null}
        onClose={() => !removeBusy && setRemoving(null)}
        title={t('duty.delete.title')}
        centered
      >
        {removing && (
          <Text size="sm">
            {t('duty.delete.confirm', { name: removing.name, from: when(removing.from), to: when(removing.to) })}
          </Text>
        )}
        {removeError && (
          <div role="alert" style={{ marginTop: 10, fontSize: 13, color: '#b00020', fontWeight: 600 }}>
            {removeError}
          </div>
        )}
        <Group justify="flex-end" mt="lg">
          <Button variant="default" onClick={() => setRemoving(null)} disabled={removeBusy}>
            {t('common.cancel')}
          </Button>
          <Button color="red" onClick={handleRemove} loading={removeBusy}>
            {t('duty.delete.submit')}
          </Button>
        </Group>
      </Modal>
    </div>
  );
}
