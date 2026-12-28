import { CrmSplitView } from '@/components/crm/CrmSplitView';

export default async function CrmPage({
  searchParams,
}: {
  searchParams: Promise<{ clientId?: string }>;
}) {
  const { clientId } = await searchParams;
  return <CrmSplitView initialClientId={clientId} />;
}
