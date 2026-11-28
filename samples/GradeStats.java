import java.util.Locale;
import java.util.Scanner;

public class GradeStats {
    public static void main(String[] args) {
        Scanner input = new Scanner(System.in);
        String line = input.hasNextLine() ? input.nextLine() : "";
        long sum = 0;
        int count = 0;
        int max = 0;

        for (String token : line.split("[\\s,，　]+")) {
            if (token.isEmpty()) continue;
            try {
                if (!token.matches("[0-9]+")) throw new NumberFormatException();
                int score = Integer.parseInt(token);
                if (score > 100) throw new NumberFormatException();
                sum += score;
                count++;
                max = Math.max(max, score);
            } catch (NumberFormatException error) {
                System.out.println("请输入 0 到 100 的整数成绩。");
                return;
            }
        }

        if (count == 0) {
            System.out.println("没有成绩可统计。");
            return;
        }

        long rounded = (sum * 100 + count / 2) / count;
        System.out.printf(Locale.ROOT, "人数：%d%n平均分：%.2f%n最高分：%d%n", count, rounded / 100.0, max);
    }
}