'use strict';

process.env.ESSAY_SKIP_AI = '1';
process.env.ESSAY_HOMEWORK_STORE = require('path').join(__dirname, '..', '.data', 'essay-homework-check.json');

const store = require('../src/services/essayHomeworkStore');
const coach = require('../src/services/essayCoachService');
const essay = require('../src/services/essayHomeworkService');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function main() {
  store.resetForTests();

  const essayText = [
    'I want to talk about friendship. Friendship is important for students.',
    'My friend help me when I am sad. We go to the park and play soccer.',
    'Sometime we fight but we say sorry. I think friend make school better.',
    'In conclusion friendship is a treasure for every student in our class.'
  ].join('\n\n');

  assert(coach.wordCount(essayText) >= 20, 'sample essay should be long enough');
  assert(coach.locateQuote(essayText, 'My friend help me').start >= 0, 'quote should locate');
  assert(!coach.sanitizeComment({
    category: 'grammar',
    quote: 'My friend help me',
    hint: 'Change it to: My friend helps me when I am sad.'
  }, essayText), 'rewrite hints must be rejected');
  const clean = coach.sanitizeComment({
    category: 'grammar',
    quote: 'My friend help me',
    hint: 'Look at the verb after friend. Does one friend need an -s ending?',
    errorCode: 'SV'
  }, essayText);
  assert(clean && clean.errorCode === 'SV', 'grammar hint should survive');

  await essay.createAssignmentFromHomework('hw_check', 'class_check', {
    description: 'Write a 5-paragraph essay about friendship.',
    writingLevel: 'elementary_upper'
  });

  let workspace = await essay.getStudentWorkspace('stu1', 'class_check', 'hw_check');
  assert(workspace.canEdit, 'student should be able to write');
  await essay.saveStudentDraft('stu1', 'class_check', 'hw_check', essayText);
  workspace = await essay.submitStudentDraft('stu1', 'class_check', 'hw_check');
  assert(workspace.review.stage === 'submitted', 'draft 1 should be submitted');
  assert(!workspace.canEdit, 'submitted draft should lock');
  assert(workspace.comments.length === 0, 'student should not see comments before teacher send');

  const draft = await store.getDraft('hw_check', 'stu1', 1);
  await store.saveComment({
    commentId: 'esc_logic',
    homeworkId: 'hw_check',
    studentId: 'stu1',
    draftNo: 1,
    category: 'logic',
    quote: 'Friendship is important for students.',
    hint: 'Can you add one specific example of a time a friend helped you?',
    status: 'approved',
    source: 'teacher'
  });
  await store.saveComment({
    commentId: 'esc_grammar',
    homeworkId: 'hw_check',
    studentId: 'stu1',
    draftNo: 1,
    category: 'grammar',
    quote: 'My friend help me',
    hint: 'Look at the verb after friend. Does one friend need an -s ending?',
    errorCode: 'SV',
    status: 'approved',
    source: 'ai'
  });

  // sendFeedback needs roster lookup; mark comments sent the same way the teacher send path does.
  const comments = await store.listComments('hw_check', 'stu1', 1);
  for (const comment of comments) {
    if (comment.category === 'logic') await store.saveComment({ ...comment, status: 'sent' });
  }
  await store.saveReview({
    homeworkId: 'hw_check',
    studentId: 'stu1',
    stage: 'feedback',
    encouragement: 'You chose a clear topic. Start with the example.',
    sendMode: 'stage1',
    currentDraftNo: 2,
    aiStatus: 'skipped'
  });
  await store.saveDraft({
    draftId: 'esd_2',
    homeworkId: 'hw_check',
    studentId: 'stu1',
    draftNo: 2,
    body: draft.body,
    wordCount: draft.wordCount,
    status: 'draft'
  });

  workspace = await essay.getStudentWorkspace('stu1', 'class_check', 'hw_check');
  assert(workspace.review.stage === 'feedback', 'student should see feedback stage');
  assert(workspace.comments.length === 1, 'stage 1 should show only sent comments');
  assert(workspace.comments[0].category === 'logic', 'stage 1 comment should be logic');
  assert(workspace.previousDraft && workspace.previousDraft.draftNo === 1, 'revision should keep draft 1 visible');
  assert(workspace.canEdit, 'student should revise draft 2');

  const revised = essayText.replace('My friend help me', 'My friend helps me') + ' One day she shared her lunch with me.';
  await essay.saveStudentDraft('stu1', 'class_check', 'hw_check', revised);
  workspace = await essay.submitStudentDraft('stu1', 'class_check', 'hw_check');
  assert(workspace.review.stage === 'resubmitted', 'draft 2 should be resubmitted');
  assert(workspace.comments.length === 1, 'student should still see sent comments after resubmitting');
  assert(workspace.comments[0].category === 'logic', 'resubmitted view should keep the sent stage 1 comment');

  console.log('essay homework check passed');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
