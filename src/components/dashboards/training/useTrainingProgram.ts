import { useEffect, useState } from "react";
import { collection, doc, getDoc, getDocs, query, where } from "firebase/firestore";
import { db } from "@/firebase";
import { type CourseProgress, learnerCourseKey, listCatalog, progressForLearners } from "@/components/courses/learnerCourses";
import type { Training, TrainingEnrollment } from "@/components/trainings/trainingStorage";
import { type BookedSession, loadBookedSessions, orderedPlan } from "@/components/trainings/trainingPlan";
import type { Appointment } from "@/types/appointment";

/** Is the active programme id a training? (Trainings are listed in the programme picker.) */
export function useActiveTraining(programId?: string) {
  const [training, setTraining] = useState<Training | null>(null);
  const [checking, setChecking] = useState(!!programId);
  useEffect(() => {
    if (!programId) {
      setTraining(null);
      setChecking(false);
      return;
    }
    let cancelled = false;
    setChecking(true);
    getDoc(doc(db, "trainings", programId))
      .then((snap) => !cancelled && setTraining(snap.exists() ? ({ ...(snap.data() as Omit<Training, "id">), id: snap.id }) : null))
      .catch(() => !cancelled && setTraining(null))
      .finally(() => !cancelled && setChecking(false));
    return () => {
      cancelled = true;
    };
  }, [programId]);
  return { training, checking };
}

export type TrainingProgramData = {
  smes: TrainingEnrollment[];
  booked: Record<string, BookedSession>;
  /** Invitations for this training's sessions, by appointmentSessionId. */
  invitations: Record<string, Appointment[]>;
  progress: Record<string, CourseProgress>;
  courseTitles: Record<string, string>;
};

/** Everything the training dashboard shows, loaded for one training. */
export function useTrainingProgram(training: Training | null) {
  const [data, setData] = useState<TrainingProgramData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!training) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    (async () => {
      try {
        const sessionIds = orderedPlan(training.plan)
          .map((s) => s.appointmentSessionId)
          .filter((id): id is string => !!id);
        const [enrollSnap, booked, apptSnap, catalog] = await Promise.all([
          getDocs(query(collection(db, "trainingEnrollments"), where("trainingId", "==", training.id))),
          loadBookedSessions(sessionIds),
          getDocs(query(collection(db, "appointments"), where("programId", "==", training.id))),
          listCatalog().catch(() => []),
        ]);
        const smes = enrollSnap.docs.map((d) => ({ ...(d.data() as Omit<TrainingEnrollment, "id">), id: d.id }));
        const invitations: Record<string, Appointment[]> = {};
        apptSnap.docs.forEach((d) => {
          const a = { ...(d.data() as Appointment), id: d.id } as Appointment & { id: string };
          if (a.status === "cancelled" || !a.appointmentSessionId) return;
          (invitations[a.appointmentSessionId] ||= []).push(a);
        });
        const pairs = smes.flatMap((e) =>
          e.status === "enrolled" && e.userId ? (training.courseIds || []).map((courseId) => ({ learnerId: e.userId!, courseId })) : []
        );
        const progress = pairs.length ? await progressForLearners(pairs).catch(() => ({})) : {};
        if (!cancelled)
          setData({ smes, booked, invitations, progress, courseTitles: Object.fromEntries(catalog.map((c) => [c.id, c.title])) });
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not load this training.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [training, retry]);

  return { data, loading, error, reload: () => setRetry((n) => n + 1) };
}

export const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

export type SmeRow = {
  sme: TrainingEnrollment;
  /** Held sessions the SME was invited to, and how many of them anyone from it attended. */
  attended: number;
  held: number;
  /** Its people's invitations to those sessions (an SME sends several), and how many attended. */
  peopleAttended: number;
  peopleInvited: number;
  coursePercent: number | null;
  averageScore: number | null;
  flags: string[];
};

/**
 * The training's figures, shared by the training dashboard and the training
 * report so both count the same way. With a range, only sessions that start
 * in it count (sessions not booked yet always show).
 */
export function buildTrainingView(data: TrainingProgramData, training: Training, range?: [Date, Date]) {
    const enrolled = data.smes.filter((s) => s.status === "enrolled");
    const discontinued = data.smes.filter((s) => s.status === "discontinued").length;
    const now = Date.now();
    const plan = orderedPlan(training.plan);
    const sessions = plan.map((p) => {
        const booked = p.appointmentSessionId ? data.booked[p.appointmentSessionId] : undefined;
        const invites = p.appointmentSessionId ? data.invitations[p.appointmentSessionId] || [] : [];
        const start = booked?.startAt?.toDate?.() || (p.startAt ? new Date(p.startAt) : null);
        return {
            plan: p,
            booked,
            invites,
            start,
            held: booked?.status === "completed",
            cancelled: booked?.status === "cancelled",
            upcoming: !!booked && booked.status !== "completed" && booked.status !== "cancelled" && !!start && start.getTime() >= now,
        };
    });
    // A report period keeps the sessions that start in it. Sessions not
    // booked yet have no date, so they stay in to show what is unscheduled.
    const inPeriod = range
        ? sessions.filter((s) => !s.booked || (!!s.start && s.start.getTime() >= range[0].getTime() && s.start.getTime() <= range[1].getTime()))
        : sessions;
    const live = inPeriod.filter((s) => !s.cancelled);
    const held = live.filter((s) => s.held);
    const upcoming = live.filter((s) => s.upcoming).sort((a, b) => a.start!.getTime() - b.start!.getTime());
    const heldInvites = held.flatMap((s) => s.invites);
    const attendedTotal = heldInvites.filter((i) => i.attendance?.status === "attended").length;

    const courseIds = (training.courseIds || []).filter((id) => data.courseTitles[id]);
    const withLogin = enrolled.filter((s) => s.userId);
    const courses = courseIds.map((courseId) => {
        const values = withLogin.map((s) => data.progress[learnerCourseKey(s.userId!, courseId)]);
        const percents = values.map((v) => v?.percent || 0);
        return {
            courseId,
            title: data.courseTitles[courseId],
            average: percents.length ? Math.round(percents.reduce((a, b) => a + b, 0) / percents.length) : 0,
            completed: values.filter((v) => v && v.required && v.completed === v.required).length,
            started: values.filter(Boolean).length,
        };
    });
    const allScores = Object.values(data.progress).flatMap((p) => p.scores || []);
    const averageScore = allScores.length ? Math.round(allScores.reduce((n, s) => n + s.score, 0) / allScores.length) : null;
    const passRate = allScores.length ? pct(allScores.filter((s) => s.score >= s.passMark).length, allScores.length) : null;

    const rows: SmeRow[] = enrolled.map((sme) => {
        // Judged per session: the SME attended a session when any of its people did.
        // Counting each person's invitation would flag an SME that sent three
        // people to one session and two came.
        const mySessions = held.map((s) => s.invites.filter((i) => i.smeId === sme.id)).filter((invites) => invites.length);
        const attended = mySessions.filter((invites) => invites.some((i) => i.attendance?.status === "attended")).length;
        const mine = mySessions.flat();
        const peopleAttended = mine.filter((i) => i.attendance?.status === "attended").length;
        const progress = sme.userId ? courseIds.map((c) => data.progress[learnerCourseKey(sme.userId!, c)]) : [];
        const coursePercent = sme.userId && courseIds.length ? Math.round(progress.reduce((n, p) => n + (p?.percent || 0), 0) / courseIds.length) : null;
        const scores = progress.flatMap((p) => p?.scores || []);
        const flags: string[] = [];
        if (!sme.userId) flags.push("No portal login");
        if (mySessions.length >= 2 && attended / mySessions.length < 0.75) flags.push("Low attendance");
        if (coursePercent === 0) flags.push("Courses not started");
        if (scores.some((s) => s.score < s.passMark)) flags.push("Failed an assessment");
        return {
            sme,
            attended,
            held: mySessions.length,
            peopleAttended,
            peopleInvited: mine.length,
            coursePercent,
            averageScore: scores.length ? Math.round(scores.reduce((n, s) => n + s.score, 0) / scores.length) : null,
            flags,
        };
    });
    const overallCourse = rows.filter((r) => r.coursePercent !== null);
    return {
        enrolled,
        discontinued,
        withLogin,
        plan,
        live,
        held,
        upcoming,
        attendanceRate: heldInvites.length ? pct(attendedTotal, heldInvites.length) : null,
        courses,
        averageScore,
        passRate,
        rows,
        attention: rows.filter((r) => r.flags.length).sort((a, b) => b.flags.length - a.flags.length),
        courseAverage: overallCourse.length ? Math.round(overallCourse.reduce((n, r) => n + (r.coursePercent || 0), 0) / overallCourse.length) : null,
    };
}

export type TrainingView = ReturnType<typeof buildTrainingView>;

export { learnerCourseKey };
