import { PortalApp } from '@/components/portal-app';

type PageProps = { params: { segments: string[] } };

export default function CatchAllPage({ params }: PageProps) {
  const path = `/${params.segments.join('/')}`;
  return <PortalApp initialPath={path} />;
}
