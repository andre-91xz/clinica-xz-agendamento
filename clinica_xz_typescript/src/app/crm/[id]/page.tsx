import { CrmSplitView } from '@/components/crm/CrmSplitView';

export default async function CrmClientPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <CrmSplitView initialClientId={id} />;
}
