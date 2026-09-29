import { notFound } from "next/navigation";
import Link from "next/link";
import { Calendar, MapPin, AlertTriangle, ArrowLeft } from "lucide-react";
import { getReportByIdAction } from "@/app/actions/get-report";
import { Badge } from "@/components/ui/badge";
import WorkConsole from "@/components/officer/work-console";

/**
 * Was a client component that never fetched anything: the effect set loading to false and
 * left a hardcoded `mockReport` (user_id "u-123", Delhi coordinates, /placeholder.png — a
 * file that does not exist in public/) as the only thing rendered, behind an
 * `if (false && loading)` branch that could never run.
 *
 * Server component now, so the report is fetched before render. `params` is a Promise in
 * Next 16; reading it synchronously is the bug this file used to have, and plain tsc does
 * not catch it — only next build's generated route types do.
 */
export default async function OfficerReportDetail({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    const report = await getReportByIdAction(id);

    if (!report) notFound();

    return (
        <div className="max-w-2xl mx-auto space-y-6">
            <Link
                href="/officer"
                className="inline-flex items-center gap-2 text-slate-400 hover:text-white text-sm font-medium transition-colors"
            >
                <ArrowLeft className="h-4 w-4" />
                Back to Console
            </Link>

            <div className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden">
                <div className="h-48 bg-slate-800 relative">
                    {report.image_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                            src={report.image_url}
                            alt={`Evidence for ${report.category}`}
                            className="absolute inset-0 h-full w-full object-cover"
                        />
                    ) : (
                        <div className="absolute inset-0 flex items-center justify-center text-slate-600 font-mono text-xs">
                            [ NO SCENE PHOTO ]
                        </div>
                    )}
                </div>

                <div className="p-6">
                    <div className="flex justify-between items-start mb-4">
                        <div>
                            <h1 className="text-2xl font-bold text-white">{report.category}</h1>
                            <div className="flex items-center gap-3 mt-2 text-sm text-slate-400">
                                <span className="flex items-center gap-1">
                                    <Calendar className="h-3.5 w-3.5" />
                                    {new Date(report.created_at).toLocaleDateString()}
                                </span>
                                <span className="flex items-center gap-1">
                                    <MapPin className="h-3.5 w-3.5" />
                                    {report.lat.toFixed(4)}, {report.lng.toFixed(4)}
                                </span>
                            </div>
                        </div>
                        <Badge className={`${report.priority === 'URGENT' ? 'bg-red-900 text-red-200' :
                                'bg-blue-900 text-blue-200'
                            } border-0 uppercase`}>
                            {report.priority ?? 'NORMAL'} PRIORITY
                        </Badge>
                    </div>

                    <div className="bg-slate-950 p-4 rounded border border-slate-800 mb-6">
                        <div className="flex items-start gap-3">
                            <AlertTriangle className="h-5 w-5 text-orange-500 shrink-0 mt-0.5" />
                            <p className="text-slate-300 text-sm leading-relaxed">
                                {report.description || 'No description was provided.'}
                            </p>
                        </div>
                    </div>

                    <WorkConsole reportId={report.id} />
                </div>
            </div>
        </div>
    );
}
