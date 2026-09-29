import { getReportByIdAction } from "@/app/actions/get-report";
import { getCommentsAction } from "@/app/actions/comments";
import ReportDetailClient from "./report-detail-client";
import { notFound } from "next/navigation";
import { DEMO_MODE } from "@/lib/demo/flags";
import { demoReport, demoUpdates } from "@/lib/demo/store";

interface ReportPageProps {
    params: Promise<{ id: string }>;
}

export default async function ReportPage({ params }: ReportPageProps) {
    const { id } = await params;

    // The citizen feed links here for every case it shows. In demo mode the feed renders the
    // seeded store, so a detail page that only knew how to ask Supabase made the app's primary
    // link a 404 — the one path a reviewer is certain to click.
    if (DEMO_MODE) {
        const demo = demoReport(decodeURIComponent(id));
        if (!demo) notFound();
        return (
            <ReportDetailClient
                report={demo}
                initialComments={[]}
                initialUpdates={demoUpdates(demo.id, true)}
                mode="demo"
            />
        );
    }

    const report = await getReportByIdAction(id);

    if (!report) {
        notFound();
    }

    const commentsResult = await getCommentsAction(id);
    // A comment thread is decoration on this page: if the read fails the report still renders.
    const comments = commentsResult.ok ? commentsResult.data : [];

    return <ReportDetailClient report={report} initialComments={comments} />;
}
