import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, Group, Loader, Table, Text, Title } from '@mantine/core';
import { fetchDutyCheck, fetchDutyPreview, sendDutyTestEmail } from './data/backendApi';
import './drivers.css';

// Test page for "Manager on duty" + missed clock-in alerts. Not in the menu:
// open /duty-check. Shows the setup, who is on duty, and what today's alerts
// would do. Nothing is sent from here except the one sample email.

function when(iso) {
  if (!iso) return '–';
  return new Date(iso).toLocaleString('en-GB', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const STATUS = {
  missing: { label: 'Alert', color: 'red' },
  'clocked-in': { label: 'Clocked in', color: 'green' },
  upcoming: { label: 'Not yet', color: 'gray' },
  unassigned: { label: 'Unassigned – no alert', color: 'yellow' },
};

function Ok({ good, children }) {
  return (
    <li style={{ color: good ? '#15803D' : '#B00020' }}>
      {good ? '✓' : '✗'} <span style={{ color: '#151922' }}>{children}</span>
    </li>
  );
}

export default function DutyCheck() {
  const [check, setCheck] = useState(null);
  const [checkError, setCheckError] = useState('');
  const [shifts, setShifts] = useState(null);
  const [shiftsError, setShiftsError] = useState('');
  const [sending, setSending] = useState(false);
  const [sendResult, setSendResult] = useState('');

  const load = useCallback(async () => {
    setCheckError('');
    setShiftsError('');
    fetchDutyCheck().then(setCheck).catch((e) => setCheckError(e.message || String(e)));
    fetchDutyPreview().then(setShifts).catch((e) => setShiftsError(e.message || String(e)));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function sendTest() {
    setSending(true);
    setSendResult('');
    try {
      const r = await sendDutyTestEmail();
      setSendResult(`Sent to ${r.sentTo}. Check that inbox (and "Other" if you use Focused Inbox).`);
    } catch (e) {
      setSendResult(`Not sent: ${e.message || String(e)}`);
    } finally {
      setSending(false);
    }
  }

  const s = check?.settings;
  const problems = check?.lists?.problems || [];

  return (
    <div className="drivers-page" style={{ maxWidth: 960, margin: '0 auto', padding: '16px' }}>
      <Group justify="space-between" mb="md">
        <Title order={2}>Manager on duty – test page</Title>
        <Group gap="xs">
          <Button variant="default" onClick={load}>Refresh</Button>
          <Button component={Link} to="/" variant="subtle">Back to schedule</Button>
        </Group>
      </Group>

      <Title order={4} mt="md">1. Setup</Title>
      {checkError && <Text c="red">{checkError}</Text>}
      {!check && !checkError && <Loader size="sm" />}
      {s && (
        <ul style={{ listStyle: 'none', paddingLeft: 0, lineHeight: 1.8 }}>
          <Ok good={s.alertsOn}>Alerts switched on (DUTY_ALERTS_ENABLED)</Ok>
          <Ok good={s.mode === 'test' ? s.testEmailSet : true}>
            Mode: <strong>{s.mode === 'test' ? 'TEST – every email goes to the test address' : 'LIVE – emails go to the manager on duty'}</strong>
            {s.mode === 'test' && !s.testEmailSet && ' (DUTY_ALERTS_TEST_EMAIL is missing)'}
          </Ok>
          <Ok good={Boolean(s.rotationStart) && check.rotationFirstFound !== false}>
            Rotation start: {s.rotationStart ? when(s.rotationStart) : 'not set (DUTY_ROTATION_START)'}
            {' · on duty that week: '}{s.rotationFirst || 'Order 1'}
            {check.rotationFirstFound === false && ' – not found in DutyManagers (check DUTY_ROTATION_FIRST)'}
          </Ok>
          <Ok good={s.senderMailboxSet}>Sending mailbox set (MAIL_SENDER_UPN)</Ok>
          <Ok good={s.timonSet}>Tímon connected</Ok>
          <Ok good={problems.length === 0}>SharePoint lists {problems.length === 0 ? 'look right' : 'need fixing:'}</Ok>
          {problems.map((p, i) => (
            <li key={i} style={{ paddingLeft: 24, color: '#B00020' }}>{p.list}: {p.message}</li>
          ))}
          <li style={{ color: '#6D7076' }}>
            Alert {s.afterMinutes} min after the shift starts · area: {s.workspace}
            {check.run?.lastRunAt ? ` · last check ${when(new Date(check.run.lastRunAt).toISOString())}` : ''}
            {check.run?.lastError ? ` · last problem: ${check.run.lastError}` : ''}
          </li>
        </ul>
      )}

      {check && (
        <>
          <Title order={4} mt="lg">2. Who is on duty</Title>
          {check.managersError && <Text c="red">{check.managersError}</Text>}
          {check.onDutyNow ? (
            <Text>
              Now: <strong>{check.onDutyNow.name}</strong> until {when(check.onDutyNow.to)}
              {check.onDutyNow.source === 'change' && ' (a change)'}
              {check.onDutyNow.source === 'last-on-duty' && ' (nobody is set – last manager on duty)'}
            </Text>
          ) : (
            <Text c="red">Nobody is on duty right now.</Text>
          )}

          {check.managers && (
            <Table mt="sm" withTableBorder striped>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Order</Table.Th><Table.Th>Name</Table.Th><Table.Th>Email</Table.Th>
                  <Table.Th>Mobile</Table.Th><Table.Th>Active</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {check.managers.map((m) => (
                  <Table.Tr key={m.name + m.email}>
                    <Table.Td>{m.order ?? <span style={{ color: '#B00020' }}>missing</span>}</Table.Td>
                    <Table.Td>{m.name}</Table.Td>
                    <Table.Td>{m.email || <span style={{ color: '#B00020' }}>missing</span>}</Table.Td>
                    <Table.Td>{m.hasMobile ? 'yes' : '–'}</Table.Td>
                    <Table.Td>{m.active ? 'yes' : 'no'}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}

          {check.rotation?.length > 0 && (
            <>
              <Text mt="sm" fw={600}>Next weeks (rotation, before changes)</Text>
              <ul style={{ marginTop: 4 }}>
                {check.rotation.map((w) => (
                  <li key={w.from}>{when(w.from)} → {w.name || '–'}</li>
                ))}
              </ul>
            </>
          )}
          {check.changes?.length > 0 && (
            <>
              <Text mt="sm" fw={600}>Changes</Text>
              <ul style={{ marginTop: 4 }}>
                {check.changes.map((c, i) => (
                  <li key={i}>{c.name}: {when(c.from)} – {when(c.to)}{c.note ? ` (${c.note})` : ''}</li>
                ))}
              </ul>
            </>
          )}
        </>
      )}

      <Title order={4} mt="lg">3. Today in Tímon – what the alert does</Title>
      <Text size="sm" c="dimmed">Nothing is sent from this list. “Alert” means an email was due 10 minutes after the start.</Text>
      {shiftsError && <Text c="red">{shiftsError}</Text>}
      {!shifts && !shiftsError && <Loader size="sm" />}
      {shifts && (
        <Table mt="sm" withTableBorder striped>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Start</Table.Th><Table.Th>Shift</Table.Th><Table.Th>Driver</Table.Th><Table.Th>Result</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {shifts.map((r) => {
              const st = STATUS[r.status] || { label: r.status, color: 'gray' };
              return (
                <Table.Tr key={r.key}>
                  <Table.Td>{r.start}</Table.Td>
                  <Table.Td>{r.label}</Table.Td>
                  <Table.Td>{r.driver || '–'}</Table.Td>
                  <Table.Td>
                    <Badge color={st.color} variant="light">{st.label}</Badge>{' '}
                    {r.status === 'clocked-in' && <Text span size="sm">at {r.clockedInAt}</Text>}
                    {r.status === 'missing' && (
                      <Text span size="sm">
                        at {r.due}{r.lateClockInAt ? ` · clocked in later, ${r.lateClockInAt}` : ''}
                        {r.alreadySent ? ' · email sent' : ''}
                      </Text>
                    )}
                    {r.message && <Text size="xs" c="dimmed" mt={4}>{r.message}</Text>}
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
      )}

      <Title order={4} mt="lg">4. Send a sample email</Title>
      <Text size="sm" c="dimmed">One made-up alert, only to the test address, to see how it looks on your phone.</Text>
      <Button mt="sm" onClick={sendTest} loading={sending}>Send sample email</Button>
      {sendResult && <Text mt="sm">{sendResult}</Text>}
    </div>
  );
}
