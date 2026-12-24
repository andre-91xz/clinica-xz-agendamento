import { WhatsappSimulator } from '@/components/chat/WhatsappSimulator';

export default async function WhatsappSimuladoPage({
  searchParams,
}: {
  searchParams: Promise<{ appointmentId?: string }>;
}) {
  const { appointmentId } = await searchParams;
  return <WhatsappSimulator initialAppointmentId={appointmentId} />;
}
