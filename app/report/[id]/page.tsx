import { getReportByIdAction } from "@/app/actions/get-report";
import { getCommentsAction } from "@/app/actions/comments";
import ReportDetailClient from "./report-detail-client";
import { notFound } from "next/navigation";

interface ReportPageProps {
    params: Promise<{ id: string }>;
}

export default async function ReportPage({ params }: ReportPageProps) {
    const { id } = await params;

    const report = await getReportByIdAction(id);

    if (!report) {
        notFound();
    }

    const commentsResult = await getCommentsAction(id);
    // A comment thread is decoration on this page: if the read fails the report still renders.
    const comments = commentsResult.ok ? commentsResult.data : [];

    return <ReportDetailClient report={report} initialComments={comments} />;
}
