export function scrollToCourseResults(document: Document): void {
  document.defaultView?.requestAnimationFrame(() => {
    document.getElementById('course-results')?.scrollIntoView({ block: 'start' });
  });
}
