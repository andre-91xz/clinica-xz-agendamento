import { CrmClientDetail } from '@/components/crm/CrmClientDetail';

export default async function CrmClientDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <CrmClientDetail clientId={id} />;
}
